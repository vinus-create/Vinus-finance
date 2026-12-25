import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { getCachedUser } from '@/lib/supabase/get-user'
import PageHeader from '@/components/layout/PageHeader'
import PnlClient from '@/components/business/PnlClient'
import { selectAll } from '@/lib/utils/select-all'
import { nowMY } from '@/lib/utils/date'
import { addUp, profitAndLoss, type PnlRow } from '@/lib/utils/pnl'
import { shopParts, type BankRow } from '@/lib/utils/shops'
import { getShopMonths } from '@/lib/admin/config'
import { getServerTranslations } from '@/lib/i18n/server'

export default async function BusinessPage({ searchParams }: { searchParams: Promise<{ y?: string }> }) {
  const { L } = await getServerTranslations()
  const user = await getCachedUser()
  if (!user) redirect('/login')
  const supabase = await createClient()
  const thisYear = nowMY().year
  const y = Number((await searchParams).y)
  const year = y >= 2000 && y <= thisYear ? y : thisYear

  const [rows, sent] = await Promise.all([
    selectAll<PnlRow>((from, to) => supabase
      .from('transactions')
      .select('id, type, amount, currency, expense_category, income_category, description, merchant_name, transaction_date')
      .eq('user_id', user.id).eq('ledger', 'business')
      .gte('transaction_date', `${year}-01-01`).lte('transaction_date', `${year}-12-31`)
      .order('transaction_date').order('id')
      .range(from, to)),
    getShopMonths(user.id),
  ])
  // from last December on: what a platform sent on 31 December is on the January statement
  const shopMonths = Object.fromEntries(Object.entries(sent).filter(([m]) => m >= `${year - 1}-12` && m <= `${year}-12`))
  const bank = Object.keys(shopMonths).length === 0 ? [] : await selectAll<BankRow>((from, to) => supabase
    .from('transactions')
    .select('id, amount, transaction_date')
    .eq('user_id', user.id).eq('currency', 'MYR').in('type', ['income', 'transfer'])
    .gte('transaction_date', `${year - 1}-11-30`).lte('transaction_date', `${year + 1}-01-08`)
    .order('transaction_date').order('id')
    .range(from, to))
  const parts = shopParts(shopMonths, bank)
  const keys = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`)
  const months = keys.map(k => profitAndLoss(rows.filter(r => r.transaction_date.startsWith(k)), parts[k]))

  return (
    <div>
      <PageHeader title={L('生意损益')} showBack />
      <PnlClient key={year} year={year} thisYear={thisYear} total={addUp(months)} months={months} last={rows.at(-1)?.transaction_date ?? null}
        shops={keys.map(k => parts[k] ? { ...parts[k].month, found: parts[k].found, lost: parts[k].lost, waiting: parts[k].waiting } : null)} />
    </div>
  )
}
