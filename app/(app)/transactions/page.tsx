import { Suspense } from 'react'
import { createClient } from '@/lib/supabase/server'
import { getCachedUser } from '@/lib/supabase/get-user'
import { redirect } from 'next/navigation'
import PageHeader from '@/components/layout/PageHeader'
import MonthNav from '@/components/transactions/MonthNav'
import TransactionsController from '@/components/transactions/TransactionsController'
import TransactionRow from '@/components/transactions/TransactionRow'
import BatchEditToolbar from '@/components/transactions/BatchEditToolbar'
import { BatchEditProvider } from '@/lib/contexts/BatchEditContext'
import TransactionSearch from '@/components/transactions/TransactionSearch'
import EmptyState from '@/components/ui/EmptyState'
import { getServerTranslations } from '@/lib/i18n/server'
import { DATE_LOCALE } from '@/lib/i18n/index'
import BookSwitch from '@/components/layout/BookSwitch'
import { chosenBook, loadBooks } from '@/lib/supabase/books'
import { ofBook, signed, whereItWent, type BookRow } from '@/lib/utils/books'
import { selectAll } from '@/lib/utils/select-all'
import { todayMY, nowMY } from '@/lib/utils/date'
import { ic } from '@/components/ui/icon'

interface Props {
  searchParams: Promise<{ month?: string; new?: string; q?: string }>
}
const money = (n: number) => `${n < 0 ? '−' : ''}RM ${Math.abs(n).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
/** Nothing on a day when my money only moved around */
const dayTotal = (rows: Array<Parameters<typeof signed>[0]>) => { const n = rows.reduce((s, r) => s + signed(r), 0); return Math.abs(n) < 0.005 ? '' : money(n) }
type Row = BookRow & { id: string; amount: number; description: string | null; merchant_name: string | null; transaction_date: string }

export default async function TransactionsPage({ searchParams }: Props) {
  const params = await searchParams
  const user = await getCachedUser()
  if (!user) redirect('/login')
  const supabase = await createClient()

  const { t, lang, L } = await getServerTranslations()

  // Parse month param, default to current month
  // Malaysia calendar, not the server's UTC (else 00:00–07:59 MYT on the 1st shows last month)
  let { year, month } = nowMY()
  if (params.month && /^\d{4}-\d{2}$/.test(params.month)) {
    const [y, m] = params.month.split('-').map(Number)
    year = y
    month = m
  }

  // Search query
  const searchQuery = params.q?.trim() ?? ''

  // Build date strings directly — avoid toISOString() which shifts by UTC offset
  const mm = String(month).padStart(2, '0')
  const lastDay = new Date(year, month, 0).getDate()
  const startOfMonth = `${year}-${mm}-01`
  const endOfMonth = `${year}-${mm}-${String(lastDay).padStart(2, '0')}`

  const monthParam = `${year}-${mm}`

  const [rows, books] = await Promise.all([
    selectAll<Row>((from, to) => supabase
      .from('transactions')
      .select('id, type, amount, currency, description, merchant_name, expense_category, income_category, transaction_date, transaction_time, account_name, to_account_name, ledger')
      .eq('user_id', user.id)
      .gte('transaction_date', startOfMonth)
      .lte('transaction_date', endOfMonth)
      .order('transaction_date', { ascending: false })
      .order('transaction_time', { ascending: false, nullsFirst: false }).order('id')
      .range(from, to)),
    loadBooks(supabase, user.id),
  ])
  const book = await chosenBook(books.hasBusiness)
  const txns = ofBook(book, rows, books.isBusiness)

  const filtered = searchQuery
    ? txns.filter(txn => `${txn.merchant_name ?? ''} ${txn.description ?? ''} ${txn.type === 'transfer' ? `${txn.account_name} ${txn.to_account_name ?? ''}` : ''}`.toLowerCase().includes(searchQuery.toLowerCase()))
    : txns

  // Month summary. Foreign rows are converted when they are read; any that could not be (no FX rate) stay listed but are not added up
  const foreignCount = txns.filter(t => (t.currency ?? 'MYR') !== 'MYR').length
  const w = whereItWent(rows, books.isBusiness)
  const sums: Array<{ text: string; n: number; colour?: string }> = book === 'business'
    ? [{ text: L('收入'), n: w.business.in, colour: 'text-emerald-700' }, { text: L('支出'), n: -w.business.out }, { text: w.toMe < 0 ? L('你放回') : L('拿给自己'), n: -w.toMe, colour: 'text-blue-700 dark:text-blue-400' }]
    : book === 'personal'
    ? [{ text: L('收入'), n: w.personal.in, colour: 'text-emerald-700' }, { text: w.toMe < 0 ? L('放回生意') : L('从生意'), n: w.toMe, colour: 'text-blue-700 dark:text-blue-400' }, { text: L('支出'), n: -w.personal.out }]
    : [{ text: L('收入'), n: w.personal.in + w.business.in, colour: 'text-emerald-700' }, { text: L('支出'), n: -w.personal.out - w.business.out }]

  // Group by date (use filtered list)
  const groups: Record<string, typeof filtered> = {}
  for (const txn of filtered) {
    const dateKey = txn.transaction_date
    if (!groups[dateKey]) groups[dateKey] = []
    groups[dateKey]!.push(txn)
  }
  const sortedDates = Object.keys(groups).sort((a, b) => b.localeCompare(a))

  function formatDate(dateStr: string) {
    const d = new Date(dateStr + 'T00:00:00')
    if (dateStr === todayMY()) return t.txn_today
    if (dateStr === todayMY(-1)) return t.txn_yesterday
    return d.toLocaleDateString(DATE_LOCALE[lang], { weekday: 'short', day: 'numeric', month: 'short' })
  }

  return (
    <div>
      <PageHeader
        title={t.txn_title}
        right={
          <a
            href={`/api/export?month=${monthParam}`}
            download
            className="text-xs text-muted-foreground bg-muted px-2.5 py-1.5 rounded-lg hover:bg-muted/70 transition-colors"
          >
            {ic(t.export_csv_btn)}
          </a>
        }
      />

      {/* Month navigation */}
      <MonthNav year={year} month={month} />

      {books.hasBusiness && <BookSwitch book={book} />}

      {/* Search bar */}
      <Suspense>
        <TransactionSearch />
      </Suspense>

      {/* Month summary strip */}
      {txns.length > 0 && (
        <div className="flex flex-wrap items-end gap-x-5 gap-y-1 border-b border-border bg-muted/30 px-4 py-2.5">
          {sums.map(x => (
            <p key={x.text} className="text-xs text-muted-foreground">{x.text}
              <span className={`block text-sm font-semibold tabular-nums ${x.colour ?? 'text-foreground'}`}>{x.n > 0 && '+'}{money(x.n)}</span>
            </p>
          ))}
          <span className="ml-auto text-xs text-muted-foreground">
            {txns.length} {t.txn_records}
            {foreignCount > 0 && <span className="ml-1 text-amber-700">{L('（{foreignCount} 笔外币未计入合计）', { foreignCount })}</span>}
          </span>
        </div>
      )}

      {/* Client component: handles ?new=1 and QuickAdd sheet */}
      <Suspense>
        <TransactionsController />
      </Suspense>

      {/* Transaction list grouped by date — wrapped for batch-edit selection */}
      <BatchEditProvider>
      <BatchEditToolbar hasTxns={sortedDates.length > 0} />
      <div className="pb-2">
        {sortedDates.length === 0 ? (
          <EmptyState
            emoji={searchQuery ? '🔍' : '📭'}
            title={searchQuery ? t.txn_no_results : t.empty_transactions}
            body={searchQuery ? `"${searchQuery}"` : t.empty_transactions_hint}
          />
        ) : (
          sortedDates.map(dateStr => (
            <div key={dateStr}>
              {/* Date header */}
              <div className="px-4 py-2 flex items-center justify-between">
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                  {formatDate(dateStr)}
                </p>
                <p className="text-xs text-muted-foreground">{dayTotal(groups[dateStr]!)}</p>
              </div>

              {/* Transactions for this date */}
              <div className="px-4 space-y-1.5">
                {groups[dateStr]!.map((txn) => (
                  <TransactionRow key={txn.id} txn={txn as unknown as Parameters<typeof TransactionRow>[0]['txn']} lang={lang} book={book} />
                ))}
              </div>
            </div>
          ))
        )}
      </div>
      </BatchEditProvider>
    </div>
  )
}
