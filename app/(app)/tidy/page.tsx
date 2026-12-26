import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { getCachedUser } from '@/lib/supabase/get-user'
import PageHeader from '@/components/layout/PageHeader'
import TidyClient from '@/components/tidy/TidyClient'
import OwnMoney, { type AskPlan, type OwnPlan } from '@/components/tidy/OwnMoney'
import { selectAll } from '@/lib/utils/select-all'
import type { TidyRow } from '@/lib/utils/tidy'
import { BOOK_COLUMNS, loadMe, withPrinter, type BookRow } from '@/lib/utils/match-book'
import { mergePlan, ownMoneyTodo, singlePlan } from '@/lib/utils/transfer-match'
import { todayMY } from '@/lib/utils/date'
import { getServerTranslations } from '@/lib/i18n/server'

export default async function TidyPage() {
  const { L } = await getServerTranslations()
  const user = await getCachedUser()
  if (!user) redirect('/login')
  const supabase = await createClient()

  const [rows, me, book] = await Promise.all([
    selectAll<TidyRow>((from, to) => supabase
      .from('transactions')
      .select('id, type, amount, merchant_name, description, transaction_date, account_name, to_account_name, ledger, expense_category, income_category')
      .eq('user_id', user.id)
      .or('expense_category.eq.other_expense,income_category.eq.other_income')
      .order('transaction_date', { ascending: false }).order('id')
      .range(from, to)),
    loadMe(supabase, user.id),
    selectAll<Omit<BookRow, 'printedOn'>>((from, to) => supabase.from('transactions').select(BOOK_COLUMNS)
      .eq('user_id', user.id).gte('transaction_date', todayMY(-400)).order('transaction_date', { ascending: false }).order('id').range(from, to)),
  ])

  const todo = ownMoneyTodo(await withPrinter(supabase, book, me.all), me)
  const sure = [...todo.twice.map(mergePlan), ...todo.single.map(r => singlePlan(r, me))] as OwnPlan[], ask = [...todo.ask.map(mergePlan), ...todo.same] as AskPlan[]
  const own = new Set([...sure, ...ask].flatMap(p => [p.keep, ...p.drop].map(r => r.id)))
  const rest = rows.filter(r => !own.has(r.id))      // asked once, not twice

  return (
    <div>
      <PageHeader title={L('一分钟整理')} showBack />
      {own.size > 0 && <OwnMoney sure={sure} ask={ask} />}
      {(rest.length > 0 || own.size === 0) && <TidyClient key={rest.length} rows={rest} ownNames={me.names} />}
    </div>
  )
}
