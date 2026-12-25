import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { getCachedUser } from '@/lib/supabase/get-user'
import PageHeader from '@/components/layout/PageHeader'
import PnlClient from '@/components/business/PnlClient'
import { selectAll } from '@/lib/utils/select-all'
import { nowMY } from '@/lib/utils/date'
import { profitAndLoss, type PnlRow } from '@/lib/utils/pnl'
import { getServerTranslations } from '@/lib/i18n/server'

export default async function BusinessPage({ searchParams }: { searchParams: Promise<{ y?: string }> }) {
  const { L } = await getServerTranslations()
  const user = await getCachedUser()
  if (!user) redirect('/login')
  const supabase = await createClient()
  const thisYear = nowMY().year
  const y = Number((await searchParams).y)
  const year = y >= 2000 && y <= thisYear ? y : thisYear

  const rows = await selectAll<PnlRow>((from, to) => supabase
    .from('transactions')
    .select('type, amount, currency, expense_category, income_category, transaction_date')
    .eq('user_id', user.id).eq('ledger', 'business')
    .gte('transaction_date', `${year}-01-01`).lte('transaction_date', `${year}-12-31`)
    .order('transaction_date').order('id')
    .range(from, to))

  const months = Array.from({ length: 12 }, (_, i) => profitAndLoss(rows.filter(r => Number(r.transaction_date.slice(5, 7)) === i + 1)))

  return (
    <div>
      <PageHeader title={L('生意损益')} showBack />
      <PnlClient key={year} year={year} thisYear={thisYear} total={profitAndLoss(rows)} months={months} last={rows.at(-1)?.transaction_date ?? null} />
    </div>
  )
}
