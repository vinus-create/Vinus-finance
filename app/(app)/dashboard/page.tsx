import { createClient } from '@/lib/supabase/server'
import { getCachedUser } from '@/lib/supabase/get-user'
import { redirect } from 'next/navigation'
import PageHeader from '@/components/layout/PageHeader'
import OutlookCard from '@/components/dashboard/OutlookCard'
import MoneyChart, { type MonthMoney } from '@/components/dashboard/MoneyChart'
import SpendingBreakdown from '@/components/dashboard/SpendingBreakdown'
import DashboardWidgets from '@/components/dashboard/DashboardWidgets'
import MonthNav from '@/components/transactions/MonthNav'
import { Bell } from 'lucide-react'
import Link from 'next/link'
import type { ExpenseCategory, IncomeCategory } from '@/lib/types/app.types'
import { EXPENSE_CATEGORY_MAP, INCOME_CATEGORY_MAP } from '@/lib/constants/categories'
import { getCategoryLabel } from '@/lib/utils/category-i18n'
import EmptyState from '@/components/ui/EmptyState'
import { getServerTranslations } from '@/lib/i18n/server'
import { DATE_LOCALE } from '@/lib/i18n/index'
import { todayMY, nowMY } from '@/lib/utils/date'
import { selectAll } from '@/lib/utils/select-all'
import { upcomingDues, verdict } from '@/lib/utils/outlook'
import { netWorth, flow, isMoneyBack } from '@/lib/utils/money'
import { Icon, IconTile } from '@/components/ui/icon'

const CASH_TYPES = ['bank', 'ewallet', 'cash']   // money you can pay with today
const STALE_DAYS = 35                             // a monthly statement is late after this
const rm = (n: number) => `RM ${Math.round(n).toLocaleString('en-MY')}`

interface TxnLite {
  id: string; type: string; amount: number; ledger: string | null; account_name: string
  transaction_date: string; expense_category: string | null; income_category: string | null
  description: string | null; merchant_name: string | null
}

interface Props {
  searchParams: Promise<{ month?: string }>
}

export default async function DashboardPage({ searchParams }: Props) {
  const params = await searchParams
  const user = await getCachedUser()
  if (!user) redirect('/login')
  const supabase = await createClient()

  const { t, lang } = await getServerTranslations()

  const my = nowMY()  // Malaysia calendar, not the server's UTC
  const key = (y: number, m: number) => {   // m may be out of 1–12
    const d = new Date(Date.UTC(y, m - 1, 1))
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
  }
  const monthKeys = Array.from({ length: 12 }, (_, i) => key(my.year, my.month - 11 + i))
  const wanted = params.month && /^\d{4}-(0[1-9]|1[0-2])$/.test(params.month) ? params.month : null
  const until = todayMY(30)

  const [txns, accountsRes, remindersRes, untidyRes, assetsRes, debtRes] = await Promise.all([
    selectAll<TxnLite>((from, to) => supabase
      .from('transactions')
      .select('id, type, amount, ledger, account_name, transaction_date, expense_category, income_category, description, merchant_name')
      .eq('user_id', user.id)
      .eq('currency', 'MYR')  // unconverted foreign rows would be summed as MYR
      .gte('transaction_date', `${wanted && wanted < monthKeys[0] ? wanted : monthKeys[0]}-01`)
      .order('transaction_date', { ascending: false }).order('id')
      .range(from, to)),
    supabase.from('accounts').select('name, account_type, balance, include_in_net_worth, last_statement_date, updated_at')
      .eq('user_id', user.id).eq('is_active', true),
    supabase.from('reminders').select('id, title, amount, due_date, frequency')
      .eq('user_id', user.id).eq('status', 'active').lte('due_date', until),
    supabase.from('transactions').select('id', { count: 'exact', head: true })
      .eq('user_id', user.id).or('expense_category.eq.other_expense,income_category.eq.other_income'),
    supabase.from('user_assets').select('estimated_value').eq('user_id', user.id),
    supabase.from('loans').select('outstanding_balance, monthly_payment').eq('user_id', user.id).eq('is_active', true),
  ])

  // Without ?month, open the newest month that has anything in it
  const newest = txns[0]?.transaction_date.slice(0, 7)
  const selected = wanted ?? (newest && newest < key(my.year, my.month) ? newest : key(my.year, my.month))
  const [year, month] = selected.split('-').map(Number)

  // ── Next 30 days: cash on hand vs what is due ─────────────
  const accounts = (accountsRes.data ?? []).map(a => ({ ...a, balance: Number(a.balance) }))
  const seen = new Map<string, { last: string; business: number; rows: number }>()
  for (const x of txns) {
    const e = seen.get(x.account_name) ?? { last: x.transaction_date, business: 0, rows: 0 }
    e.rows++
    if (x.ledger === 'business') e.business++
    seen.set(x.account_name, e)
  }
  const isBusiness = (name: string) => { const e = seen.get(name); return !!e && e.business * 2 > e.rows }
  const asOf = (a: typeof accounts[number]): string | null =>
    [a.last_statement_date, seen.get(a.name)?.last].filter(Boolean).sort().pop() ?? a.updated_at?.slice(0, 10) ?? null

  const counted = accounts.filter(a => a.include_in_net_worth)
  const cash = counted.filter(a => CASH_TYPES.includes(a.account_type))
  const sum = (list: typeof accounts) => list.reduce((s, a) => s + a.balance, 0)
  const personalCash = sum(cash.filter(a => !isBusiness(a.name)))
  const businessCash = sum(cash.filter(a => isBusiness(a.name)))
  const cards = accounts.filter(a => a.account_type === 'credit_card')
  const dues = upcomingDues((remindersRes.data ?? []) as Parameters<typeof upcomingDues>[0], cards, until)
  const need = dues.reduce((s, d) => s + d.amount, 0)

  const limit = todayMY(-STALE_DAYS)
  const fed = [...cash, ...cards].filter(a => a.account_type !== 'cash')   // accounts that come with statements
  const staleAccounts = fed.filter(a => (asOf(a) ?? '') < limit)
  const oldest = fed.map(asOf).sort((a, b) => (a ?? '').localeCompare(b ?? ''))[0] ?? null

  // ── Net worth ─────────────────────────────────────────────
  const loans = debtRes.data ?? []
  const worth = netWorth(accounts, assetsRes.data ?? [], loans)
  const invested = sum(counted.filter(a => !CASH_TYPES.includes(a.account_type) && a.account_type !== 'credit_card'))
  const untidy = untidyRes.count ?? 0

  // ── 12 months ─────────────────────────────────────────────
  const months: MonthMoney[] = monthKeys.map(k => ({ key: k, personal: [0, 0], business: [0, 0] }))
  const byKey = new Map(months.map(m => [m.key, m]))
  for (const x of txns) {
    if (x.type === 'transfer') continue
    const m = byKey.get(x.transaction_date.slice(0, 7))
    if (m) m[x.ledger === 'business' ? 'business' : 'personal'][x.type === 'income' && !isMoneyBack(x) ? 0 : 1] += isMoneyBack(x) ? -Number(x.amount) : Number(x.amount)
  }

  const monthLabel = new Date(year, month - 1, 1).toLocaleDateString(DATE_LOCALE[lang], {
    month: 'long',
    year: 'numeric',
  })

  const monthTxns = txns.filter(x => x.transaction_date.startsWith(selected))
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
    supabase.from('monthly_bills').select('amount').eq('user_id', user.id).eq('is_active', true),
    supabase.from('budgets').select('budget_amount, expense_category').eq('user_id', user.id).eq('period_year', year).eq('period_month', month),
  ])

  // monthly_bills.amount is already the monthly share (a quarterly bill is paid as amount × 3)
  const totalBills = (billsRes.data ?? []).reduce((s, b) => s + Number(b.amount), 0)
  const totalLoans = loans.filter(l => Number(l.outstanding_balance) > 0).reduce((s, l) => s + Number(l.monthly_payment), 0)
  const totalBudget = (budgetsRes.data ?? []).reduce((s, b) => s + Number(b.budget_amount), 0)
  // Budget spent = only spending in categories that have a budget set (matches budget page logic)
  const budgetedCategories = new Set((budgetsRes.data ?? []).map(b => b.expense_category))
  const budgetSpent = monthTxns
    .filter(t => t.type === 'expense' && budgetedCategories.has(t.expense_category as string))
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

      <OutlookCard result={verdict(need, personalCash, businessCash)} need={need} personal={personalCash}
        business={businessCash} dues={dues} asOf={oldest} stale={staleAccounts.length > 0} />

      {/* Net worth */}
      <Link href="/accounts" className="block mx-4 mt-3 p-4 rounded-2xl bg-card border border-border">
        <p className="text-xs text-muted-foreground">{worth.complete ? '净资产' : '净资产（还没算房子、车和贷款）'}</p>
        <p className="text-2xl font-bold tabular-nums">{rm(worth.total)}</p>
        <div className={`grid ${worth.things > 0 ? 'grid-cols-2' : 'grid-cols-3'} gap-2 mt-3 text-sm tabular-nums`}>
          <div><p className="text-xs text-muted-foreground"><Icon e="💵" /> 现金</p>{rm(personalCash + businessCash)}</div>
          <div><p className="text-xs text-muted-foreground"><Icon e="📈" /> 投资</p>{rm(invested)}</div>
          {worth.things > 0 && <div><p className="text-xs text-muted-foreground"><Icon e="🏠" /> 房子、车等</p>{rm(worth.things)}</div>}
          <div><p className="text-xs text-muted-foreground"><Icon e="💳" /> 欠款</p>{rm(worth.owe + (worth.complete ? worth.loans : 0))}</div>
        </div>
      </Link>

      {/* What to do next */}
      {(staleAccounts.length > 0 || untidy > 0) && (
        <div className="grid grid-cols-2 gap-3 px-4 mt-3">
          {staleAccounts.length > 0 && (
            <Link href="/transactions?new=1&tab=pdf" className="p-4 rounded-2xl bg-card border border-border last:odd:col-span-2">
              <p className="flex items-center gap-3 text-2xl font-bold tabular-nums"><IconTile e="📥" />{staleAccounts.length}</p>
              <p className="text-xs text-muted-foreground mt-1">个户口超过一个月没更新，一次选多份对账单导入</p>
            </Link>
          )}
          {untidy > 0 && (
            <Link href="/tidy" className="p-4 rounded-2xl bg-card border border-border last:odd:col-span-2">
              <p className="flex items-center gap-3 text-2xl font-bold tabular-nums"><IconTile e="🧹" />{untidy}</p>
              <p className="text-xs text-muted-foreground mt-1">笔还没分类，点几下就整理好</p>
            </Link>
          )}
        </div>
      )}

      <MoneyChart months={months} selected={selected} />

      <div className="mt-6"><MonthNav year={year} month={month} basePath="/dashboard" /></div>

      {/* Top spending categories */}
      <SpendingBreakdown items={topCategories} total={totalExpense} />

      {/* Recent Transactions */}
      <section className="px-4 mt-6">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">
            {t.dashboard_recent}
          </h2>
          <Link href="/transactions" className="text-sm text-emerald-600 font-medium">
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
            {recent.map((txn) => {
              const txnType = txn.type as string
              const expCat = txn.expense_category as ExpenseCategory | null
              const incCat = txn.income_category as IncomeCategory | null
              const cat = txnType === 'expense' && expCat
                ? EXPENSE_CATEGORY_MAP[expCat]
                : incCat
                ? INCOME_CATEGORY_MAP[incCat]
                : undefined
              const icon = cat?.icon ?? (txnType === 'income' ? '💰' : '💸')
              const catValue = txnType === 'expense' ? expCat : incCat
              const catLabel = catValue ? getCategoryLabel(catValue, txnType, lang) : ''
              const name = (txn.merchant_name as string | null) ?? (txn.description as string | null) ?? catLabel ?? t.txn_unnamed

              return (
                <div
                  key={txn.id as string}
                  className="flex items-center gap-3 p-3 rounded-xl bg-card border border-border"
                >
                  <IconTile e={icon} className="size-9 text-base" />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium truncate">{name}</p>
                    <p className="text-xs text-muted-foreground">{txn.transaction_date}</p>
                  </div>
                  <p className={`text-sm font-semibold ml-3 shrink-0 ${txnType === 'income' ? 'text-emerald-600' : ''}`}>
                    {txnType === 'income' ? '+' : '−'}RM {Number(txn.amount).toFixed(2)}
                  </p>
                </div>
              )
            })}
          </div>
        )}
      </section>

      <DashboardWidgets data={{ totalBills, totalLoans, totalBudget, budgetSpent, userId: user.id }} />

      <div className="h-4" />
    </div>
  )
}
