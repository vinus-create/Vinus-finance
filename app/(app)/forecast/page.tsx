import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { getCachedUser } from '@/lib/supabase/get-user'
import { getServerTranslations } from '@/lib/i18n/server'
import PageHeader from '@/components/layout/PageHeader'
import ForecastClient from '@/components/forecast/ForecastClient'
import { selectAll } from '@/lib/utils/select-all'
import { todayMY } from '@/lib/utils/date'
import { cashOnHand } from '@/lib/utils/cash'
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
    selectAll<MonthRow & { ledger: string | null; account_name: string }>((from, to) => supabase
      .from('transactions')
      .select('type, amount, currency, ledger, account_name, transaction_date, expense_category, income_category')
      .eq('user_id', user.id).gte('transaction_date', todayMY(-365))
      .order('transaction_date', { ascending: false }).order('id').range(from, to)),
    supabase.from('accounts').select('name, account_type, balance, include_in_net_worth, last_statement_date, updated_at').eq('user_id', user.id).eq('is_active', true),
    supabase.from('reminders').select('id, title, amount, due_date, frequency').eq('user_id', user.id).eq('status', 'active').lte('due_date', until),
  ])
  if (accountsRes.error ?? remindersRes.error) throw new Error((accountsRes.error ?? remindersRes.error)!.message)

  const hand = cashOnHand((accountsRes.data ?? []).map(a => ({ ...a, balance: Number(a.balance) })), rows, todayMY(-STALE_DAYS))
  // A platform loan reaches the bank together with the sales money. It is not what a usual month brings.
  const loans = Object.entries(sent).filter(([m, v]) => loanMoney(v) > 0 && rows.some(r => r.transaction_date.startsWith(m)))
    .map(([m, v]) => ({ type: 'income', amount: -loanMoney(v), currency: 'MYR', income_category: null, expense_category: null, ledger: 'business', account_name: '', transaction_date: `${m}-01` }))
  const dues = upcomingDues((remindersRes.data ?? []) as ReminderLite[], hand.cards, until)
  const view = (cash: number, mine: typeof rows) => {
    const usual = usualMonth(mine, today)
    return { cash, usual, ...forecast({ today, days: DAYS, cash, monthlyIn: usual.in, monthlyOut: usual.out, dues }) }
  }

  return (
    <div>
      <PageHeader title={L('未来 90 天')} showBack />
      <ForecastClient days={DAYS} oldest={hand.stale.length ? hand.oldest : null}
        personal={view(hand.personal, rows.filter(r => r.ledger !== 'business'))}
        all={rows.some(r => r.ledger === 'business') ? view(hand.personal + hand.business, [...rows, ...loans]) : null} />
    </div>
  )
}
