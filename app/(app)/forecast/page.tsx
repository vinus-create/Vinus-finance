import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { getCachedUser } from '@/lib/supabase/get-user'
import { getServerTranslations } from '@/lib/i18n/server'
import PageHeader from '@/components/layout/PageHeader'
import ForecastClient from '@/components/forecast/ForecastClient'
import { selectAll } from '@/lib/utils/select-all'
import { todayMY } from '@/lib/utils/date'
import { cashOnHand, type CashAccount } from '@/lib/utils/cash'
import { accountBooks, asFlow, ofBook, type BookRow } from '@/lib/utils/books'
import { chosenBook } from '@/lib/supabase/books'
import { must } from '@/lib/utils/must'
import BookSwitch from '@/components/layout/BookSwitch'
import { upcomingDues, type ReminderLite } from '@/lib/utils/outlook'
import { forecast, usualMonth, type MonthRow } from '@/lib/utils/forecast'
import { STALE_DAYS } from '@/lib/notifications/daily'
import { getShopMonths } from '@/lib/admin/config'
import { loanMoney } from '@/lib/utils/shops'

const DAYS = 90

export default async function ForecastPage() {
  const user = await getCachedUser()
  if (!user) redirect('/login')
  const { L } = await getServerTranslations()
  const supabase = await createClient()
  const today = todayMY(), until = todayMY(DAYS)

  const [sent, rows, accountsRes, remindersRes] = await Promise.all([
    getShopMonths(user.id),
    selectAll<MonthRow & BookRow>((from, to) => supabase
      .from('transactions')
      .select('type, amount, currency, ledger, account_name, to_account_name, transaction_date, expense_category, income_category')
      .eq('user_id', user.id).gte('transaction_date', todayMY(-365))
      .order('transaction_date', { ascending: false }).order('id').range(from, to)),
    must(supabase.from('accounts').select('*').eq('user_id', user.id)),
    must(supabase.from('reminders').select('*').eq('user_id', user.id).eq('status', 'active').lte('due_date', until)),
  ])

  const accounts = (accountsRes.data ?? []) as Array<CashAccount & { is_active: boolean; ledger?: string | null }>
  const { isBusiness, hasBusiness } = accountBooks(accounts, rows)
  const book = await chosenBook(hasBusiness)
  const hand = cashOnHand(accounts.filter(a => a.is_active).map(a => ({ ...a, balance: Number(a.balance) })), rows.map(r => ({ ...r, ledger: r.ledger ?? null })), todayMY(-STALE_DAYS), isBusiness)
  // A platform loan reaches the bank together with the sales money. It is not what a usual month brings.
  const loans = Object.entries(sent).filter(([m, v]) => loanMoney(v) > 0 && rows.some(r => r.transaction_date.startsWith(m)))
    .map(([m, v]) => ({ type: 'income', amount: -loanMoney(v), currency: 'MYR', income_category: null, expense_category: null, ledger: 'business', account_name: '', transaction_date: `${m}-01` }))
  const dues = upcomingDues((remindersRes.data ?? []) as ReminderLite[], hand.cards, until).filter(d => book === 'all' || d.ledger === book)
  // What I take from the shop is what I live on: money in for me, money out for the shop
  const usual = usualMonth([...ofBook(book, rows, isBusiness).map(asFlow), ...(book === 'personal' ? [] : loans)], today)
  const cash = (book === 'business' ? 0 : hand.personal) + (book === 'personal' ? 0 : hand.business)
  const view = { cash, usual, ...forecast({ today, days: DAYS, cash, monthlyIn: usual.in, monthlyOut: usual.out, dues }) }

  return (
    <div>
      <PageHeader title={L('未来 90 天')} showBack />
      {hasBusiness && <BookSwitch book={book} />}
      <ForecastClient key={book} days={DAYS} oldest={hand.stale.length ? hand.oldest : null} view={view} crosses={hasBusiness && book !== 'all'} />
    </div>
  )
}
