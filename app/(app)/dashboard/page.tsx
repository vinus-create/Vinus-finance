import { createClient } from '@/lib/supabase/server'
import { getCachedUser } from '@/lib/supabase/get-user'
import { redirect } from 'next/navigation'
import PageHeader from '@/components/layout/PageHeader'
import OutlookCard from '@/components/dashboard/OutlookCard'
import MoneyChart, { type MonthMoney } from '@/components/dashboard/MoneyChart'
import WhereItWent from '@/components/dashboard/WhereItWent'
import BookSwitch from '@/components/layout/BookSwitch'
import TransactionRow from '@/components/transactions/TransactionRow'
import SpendingBreakdown from '@/components/dashboard/SpendingBreakdown'
import DashboardWidgets from '@/components/dashboard/DashboardWidgets'
import MonthNav from '@/components/transactions/MonthNav'
import { Bell } from 'lucide-react'
import Link from 'next/link'
import type { ExpenseCategory, Loan } from '@/lib/types/app.types'
import EmptyState from '@/components/ui/EmptyState'
import { getServerTranslations } from '@/lib/i18n/server'
import { monthName } from '@/lib/i18n'
import { chosenBook } from '@/lib/supabase/books'
import { accountBooks, billBook, notPrintedYet, ofBook, whereItWent } from '@/lib/utils/books'
import { BOOK_COLUMNS, loadMe, withPrinter, type BookRow } from '@/lib/utils/match-book'
import { ownMoneyTodo } from '@/lib/utils/transfer-match'
import { must } from '@/lib/utils/must'
import { todayMY, nowMY } from '@/lib/utils/date'
import { selectAll } from '@/lib/utils/select-all'
import { upcomingDues, verdict, type ReminderLite } from '@/lib/utils/outlook'
import { netWorth, flow } from '@/lib/utils/money'
import { Icon, IconTile } from '@/components/ui/icon'
import { STALE_DAYS } from '@/lib/notifications/daily'
import { cashOnHand } from '@/lib/utils/cash'

const rm = (n: number) => `RM ${Math.round(n).toLocaleString('en-MY')}`

type TxnLite = Omit<BookRow, 'printedOn'> & { amount: number; transaction_time: string | null }

interface Props {
  searchParams: Promise<{ month?: string }>
}

export default async function DashboardPage({ searchParams }: Props) {
  const params = await searchParams
  const user = await getCachedUser()
  if (!user) redirect('/login')
  const supabase = await createClient()

  const { t, lang, L } = await getServerTranslations()

  const my = nowMY()  // Malaysia calendar, not the server's UTC
  const key = (y: number, m: number) => {   // m may be out of 1–12
    const d = new Date(Date.UTC(y, m - 1, 1))
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
  }
  const monthKeys = Array.from({ length: 12 }, (_, i) => key(my.year, my.month - 11 + i))
  const wanted = params.month && /^\d{4}-(0[1-9]|1[0-2])$/.test(params.month) ? params.month : null
  const until = todayMY(30)

  const [txns, me, remindersRes, untidyRes, assetsRes, debtRes] = await Promise.all([
    selectAll<TxnLite>((from, to) => supabase
      .from('transactions')
      .select(`${BOOK_COLUMNS}, transaction_time`)
      .eq('user_id', user.id)
      .eq('currency', 'MYR')  // unconverted foreign rows would be summed as MYR
      .gte('transaction_date', `${wanted && wanted < monthKeys[0] ? wanted : monthKeys[0]}-01`)
      .order('transaction_date', { ascending: false }).order('id')
      .range(from, to)),
    loadMe(supabase, user.id),
    must(supabase.from('reminders').select('*')
      .eq('user_id', user.id).eq('status', 'active').lte('due_date', until)),
    must(supabase.from('transactions').select('id', { count: 'exact', head: true })
      .eq('user_id', user.id).or('expense_category.eq.other_expense,income_category.eq.other_income')),
    must(supabase.from('user_assets').select('estimated_value').eq('user_id', user.id)),
    must(supabase.from('loans').select('outstanding_balance, monthly_payment, loan_type').eq('user_id', user.id).eq('is_active', true)),
  ])

  // Without ?month, open the newest month that has anything in it
  const newest = txns[0]?.transaction_date.slice(0, 7)
  const selected = wanted ?? (newest && newest < key(my.year, my.month) ? newest : key(my.year, my.month))
  const [year, month] = selected.split('-').map(Number)

  // ── Whose money? ──────────────────────────────────────────
  const { isBusiness, hasBusiness } = accountBooks(me.all, txns)
  const book = await chosenBook(hasBusiness)
  const mine = (b: 'personal' | 'business') => book === 'all' || book === b
  const accounts = me.all.filter(a => a.is_active).map(a => ({ ...a, updated_at: a.updated_at ?? null, balance: Number(a.balance) }))
  const shown = accounts.filter(a => mine(isBusiness(a.name) ? 'business' : 'personal'))

  // ── Next 30 days: cash on hand vs what is due ─────────────
  const { personal: personalCash, business: businessCash, cards, stale: staleAccounts, oldest } = cashOnHand(accounts, txns, todayMY(-STALE_DAYS), isBusiness)
  const allDues = upcomingDues((remindersRes.data ?? []) as ReminderLite[], cards, until)
  const dues = allDues.filter(d => mine(d.ledger))
  const owed = (b: 'personal' | 'business') => allDues.filter(d => d.ledger === b).reduce((s, d) => s + d.amount, 0)
  const need = dues.reduce((s, d) => s + d.amount, 0)
  const answer = book === 'business' ? verdict(need, businessCash) : book === 'personal' ? verdict(need, personalCash) : verdict(owed('personal'), personalCash, businessCash, owed('business'))

  // ── Net worth ─────────────────────────────────────────────
  const loans = (debtRes.data ?? []) as Array<Pick<Loan, 'outstanding_balance' | 'monthly_payment' | 'loan_type'>>
  const shownLoans = loans.filter(l => mine(l.loan_type === 'business_loan' ? 'business' : 'personal'))
  const worth = netWorth(shown, mine('personal') ? assetsRes.data ?? [] : [], shownLoans)
  const invested = shown.filter(a => a.include_in_net_worth && !['bank', 'ewallet', 'cash', 'credit_card'].includes(a.account_type)).reduce((s, a) => s + a.balance, 0)
  const cash = (mine('personal') ? personalCash : 0) + (mine('business') ? businessCash : 0)
  const untidy = untidyRes.count ?? 0

  // ── My own money, booked twice or as income ───────────────
  const todo = ownMoneyTodo(await withPrinter(supabase, txns, me.all), me)
  const moving = todo.twice.length + todo.single.length, asking = todo.ask.length + todo.same.length

  // ── 12 months ─────────────────────────────────────────────
  const byMonth = new Map<string, TxnLite[]>()
  for (const x of txns) { const k = x.transaction_date.slice(0, 7); byMonth.set(k, [...byMonth.get(k) ?? [], x]) }
  const months: MonthMoney[] = monthKeys.map(k => {
    const w = whereItWent(byMonth.get(k) ?? [], isBusiness), taken = Math.max(0, w.toMe), back = Math.max(0, -w.toMe)
    return book === 'all' ? { key: k, in: w.personal.in + w.business.in, out: w.personal.out + w.business.out, movedIn: 0, movedOut: 0 }
      : book === 'personal' ? { key: k, in: w.personal.in, out: w.personal.out, movedIn: taken, movedOut: back }
      : { key: k, in: w.business.in, out: w.business.out, movedIn: back, movedOut: taken }
  })

  const all = byMonth.get(selected) ?? []
  const monthTxns = ofBook(book, all, isBusiness)
  const totalExpense = flow(monthTxns).expense

  // All expense categories, biggest first
  const catSpend: Record<string, number> = {}
  for (const txn of monthTxns) {
    if (txn.type === 'expense' && txn.expense_category) {
      const cat = txn.expense_category as string
      catSpend[cat] = (catSpend[cat] ?? 0) + Number(txn.amount)
    }
  }
  const topCategories = Object.entries(catSpend)
    .sort(([, a], [, b]) => b - a)
    .map(([category, amount]) => ({ category: category as ExpenseCategory, amount }))

  const recent = monthTxns.slice(0, 5)

  // ── Widget data (parallel fetch) ──────────────────────────
  const [billsRes, budgetsRes] = await Promise.all([
    must(supabase.from('monthly_bills').select('amount, expense_category, auto_deduct_account').eq('user_id', user.id).eq('is_active', true)),
    must(supabase.from('budgets').select('budget_amount, expense_category').eq('user_id', user.id).eq('period_year', year).eq('period_month', month)),
  ])

  // monthly_bills.amount is already the monthly share (a quarterly bill is paid as amount × 3)
  const totalBills = (billsRes.data ?? []).filter(b => mine(billBook(b, isBusiness))).reduce((s, b) => s + Number(b.amount), 0)
  const totalLoans = shownLoans.filter(l => Number(l.outstanding_balance) > 0).reduce((s, l) => s + Number(l.monthly_payment), 0)
  const totalBudget = (budgetsRes.data ?? []).reduce((s, b) => s + Number(b.budget_amount), 0)
  // Budget spent = only spending in categories that have a budget set (matches budget page logic)
  const budgetedCategories = new Set((budgetsRes.data ?? []).map(b => b.expense_category))
  const budgetSpent = all
    .filter(t => t.type === 'expense' && t.ledger !== 'business' && budgetedCategories.has(t.expense_category as string))
    .reduce((s, t) => s + Number(t.amount), 0)

  return (
    <div>
      <PageHeader
        title="Vinus Finance"
        right={
          <Link href="/reminders" aria-label={t.reminders_title}>
            <Bell className="w-6 h-6 text-muted-foreground" />
          </Link>
        }
      />

      {hasBusiness && <BookSwitch book={book} />}

      <OutlookCard result={answer} need={need} personal={mine('personal') ? personalCash : 0} business={mine('business') ? businessCash : 0} book={hasBusiness ? book : 'personal'}
        dues={dues} asOf={oldest} stale={staleAccounts.length > 0} />

      {/* What to do next */}
      {moving + asking > 0 && (
        <Link href="/tidy" className="mx-4 mt-3 flex items-center gap-3 rounded-2xl border border-blue-200 bg-blue-50 p-4 text-blue-900 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-200">
          <IconTile e="🔄" />
          <span className="flex-1 text-sm">{moving > 0 ? L('{n} 笔其实是你自己的钱在搬家，按一下改好', { n: moving }) : L('有 {n} 题要问你：是不是同一笔钱？', { n: asking })}</span>
          <span aria-hidden>→</span>
        </Link>
      )}
      {(staleAccounts.length > 0 || untidy > 0) && (
        <div className="grid grid-cols-2 gap-3 px-4 mt-3">
          {staleAccounts.length > 0 && (
            <Link href="/transactions?new=1&tab=pdf" className="p-4 rounded-2xl bg-card border border-border last:odd:col-span-2">
              <p className="flex items-center gap-3 text-2xl font-bold tabular-nums"><IconTile e="📥" />{staleAccounts.length}</p>
              <p className="text-xs text-muted-foreground mt-1">{L('个户口超过一个月没更新，一次选多份对账单导入')}</p>
            </Link>
          )}
          {untidy > 0 && (
            <Link href="/tidy" className="p-4 rounded-2xl bg-card border border-border last:odd:col-span-2">
              <p className="flex items-center gap-3 text-2xl font-bold tabular-nums"><IconTile e="🧹" />{untidy}</p>
              <p className="text-xs text-muted-foreground mt-1">{L('笔还没分类，点几下就整理好')}</p>
            </Link>
          )}
        </div>
      )}

      <div className="mt-6"><MonthNav year={year} month={month} basePath="/dashboard" /></div>

      <WhereItWent flow={whereItWent(all, isBusiness)} month={monthName(lang, selected)} book={book} hasBusiness={hasBusiness} L={L}
        missing={{ business: notPrintedYet(accounts.filter(a => isBusiness(a.name)), selected, todayMY()), personal: notPrintedYet(accounts.filter(a => !isBusiness(a.name) && a.account_type !== 'investment'), selected, todayMY()) }} />
      <MoneyChart months={months} selected={selected} lang={lang} L={L}
        moved={book === 'business' ? { in: L('你放回'), out: L('拿给自己') } : { in: L('从生意'), out: L('放回生意') }} />

      {/* Top spending categories */}
      <SpendingBreakdown items={topCategories} total={totalExpense} />

      {/* Net worth */}
      <Link href="/accounts" className="block mx-4 mt-6 p-4 rounded-2xl bg-card border border-border">
        <p className="text-xs text-muted-foreground">{worth.complete ? L('净资产') : L('净资产（还没算房子、车和贷款）')}</p>
        <p className="text-2xl font-bold tabular-nums">{rm(worth.total)}</p>
        <div className={`grid ${worth.things > 0 ? 'grid-cols-2' : 'grid-cols-3'} gap-2 mt-3 text-sm tabular-nums`}>
          <div><p className="text-xs text-muted-foreground"><Icon e="💵" />{' '}{L('现金')}</p>{rm(cash)}</div>
          <div><p className="text-xs text-muted-foreground"><Icon e="📈" />{' '}{L('投资')}</p>{rm(invested)}</div>
          {worth.things > 0 && <div><p className="text-xs text-muted-foreground"><Icon e="🏠" />{' '}{L('房子、车等')}</p>{rm(worth.things)}</div>}
          <div><p className="text-xs text-muted-foreground"><Icon e="💳" />{' '}{L('欠款')}</p>{rm(worth.owe + (worth.complete ? worth.loans : 0))}</div>
        </div>
      </Link>

      {/* Recent Transactions */}
      <section className="px-4 mt-6">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">
            {t.dashboard_recent}
          </h2>
          <Link href="/transactions" className="text-sm text-emerald-700 font-medium">
            {t.dashboard_view_all}
          </Link>
        </div>

        {recent.length === 0 ? (
          <EmptyState
            emoji="📭"
            title={t.empty_transactions}
            body={t.empty_transactions_hint}
          />
        ) : (
          <div className="space-y-2">
            {recent.map(txn => <TransactionRow key={txn.id} txn={txn as unknown as Parameters<typeof TransactionRow>[0]['txn']} lang={lang} showDate book={book} />)}
          </div>
        )}
      </section>

      <DashboardWidgets data={{ totalBills, totalLoans, totalBudget: mine('personal') ? totalBudget : 0, budgetSpent, userId: user.id }} />

      <div className="h-4" />
    </div>
  )
}
