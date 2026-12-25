import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { getCachedUser } from '@/lib/supabase/get-user'
import PageHeader from '@/components/layout/PageHeader'
import TidyClient from '@/components/tidy/TidyClient'
import { selectAll } from '@/lib/utils/select-all'
import type { TidyRow } from '@/lib/utils/tidy'
import { getServerTranslations } from '@/lib/i18n/server'

export default async function TidyPage() {
  const { L } = await getServerTranslations()
  const user = await getCachedUser()
  if (!user) redirect('/login')
  const supabase = await createClient()

  const [rows, profileRes, businessRes, accountsRes] = await Promise.all([
    selectAll<TidyRow>((from, to) => supabase
      .from('transactions')
      .select('id, type, amount, merchant_name, description, transaction_date, account_name, to_account_name, ledger, expense_category, income_category')
      .eq('user_id', user.id)
      .or('expense_category.eq.other_expense,income_category.eq.other_income')
      .order('transaction_date', { ascending: false }).order('id')
      .range(from, to)),
    supabase.from('profiles').select('full_name, display_name').eq('id', user.id).maybeSingle(),
    supabase.from('business_profiles').select('business_name').eq('user_id', user.id).maybeSingle(),
    supabase.from('accounts').select('name').eq('user_id', user.id),
  ])

  // Money to or from these names is the user's own: their name, their business,
  // and what they put in brackets on an account ("Maybank Islamic (MY SHOP)").
  const ownNames = [
    profileRes.data?.full_name, profileRes.data?.display_name, businessRes.data?.business_name,
    ...(accountsRes.data ?? []).map(a => /\((.{5,})\)/.exec(a.name)?.[1]),
  ].filter((n): n is string => !!n)

  return (
    <div>
      <PageHeader title={L('一分钟整理')} showBack />
      <TidyClient rows={rows} ownNames={ownNames} />
    </div>
  )
}
