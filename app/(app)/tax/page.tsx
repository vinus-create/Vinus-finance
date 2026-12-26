import { createClient } from '@/lib/supabase/server'
import { getCachedUser } from '@/lib/supabase/get-user'
import { redirect } from 'next/navigation'
import PageHeader from '@/components/layout/PageHeader'
import TaxReliefCard from '@/components/tax/TaxReliefCard'
import TaxClient from '@/components/tax/TaxClient'
import { totalRelief } from '@/lib/utils/tax-calc'
import type { TaxFormType } from '@/lib/types/app.types'
import EmptyState from '@/components/ui/EmptyState'
import { getServerTranslations } from '@/lib/i18n/server'
import { nowMY } from '@/lib/utils/date'
import { selectAll } from '@/lib/utils/select-all'
import { mergeReliefs, reliefsFromTxns, type ReliefTxn } from '@/lib/utils/tax-auto'
import { must } from '@/lib/utils/must'

interface Props {
  searchParams: Promise<{ year?: string }>
}

export default async function TaxPage({ searchParams }: Props) {
  const user = await getCachedUser()
  if (!user) redirect('/login')
  const supabase = await createClient()

  const { t } = await getServerTranslations()
  const { year: yearParam } = await searchParams

  // Forms for last year are due in April to July; after that the running year is the one that can still be planned
  const { year: thisYear, month } = nowMY()
  const wanted = parseInt(yearParam ?? '', 10)
  const assessmentYear = wanted >= 2020 && wanted <= thisYear ? wanted : month <= 7 ? thisYear - 1 : thisYear

  // Fetch profile for tax form type
  const { data: profile } = await must(supabase
    .from('profiles')
    .select('tax_form_type')
    .eq('id', user.id)
    .single())

  const taxForm: TaxFormType = profile?.tax_form_type ?? 'BE'

  // Fetch this year's tax reliefs
  const { data: reliefs } = await must(supabase
    .from('tax_reliefs')
    .select('category, claimed_amount, linked_transaction_ids')
    .eq('user_id', user.id)
    .eq('assessment_year', assessmentYear)
    .order('created_at', { ascending: true }))

  const deductible = await selectAll<ReliefTxn>((from, to) => supabase
    .from('transactions')
    .select('type, expense_category, amount, currency, ledger, is_tax_deductible')
    .eq('user_id', user.id).eq('type', 'expense').eq('is_tax_deductible', true)
    .gte('transaction_date', `${assessmentYear}-01-01`).lte('transaction_date', `${assessmentYear}-12-31`)
    .order('id').range(from, to))
  const { auto, maybe } = reliefsFromTxns(deductible)
  const reliefList = mergeReliefs(reliefs ?? [], auto)
  const typed = new Set(reliefList.filter(r => r.manual > 0).map(r => r.category))
  const suggestions = Object.entries(maybe).filter(([c]) => !typed.has(c)).map(([category, sum]) => ({ category, ...sum }))

  const total = totalRelief(reliefList)

  return (
    <div>
      <PageHeader title={t.tax_title} showBack />

      {/* Client component: year nav + BE/B toggle + tabs */}
      <TaxClient
        year={assessmentYear}
        maxYear={thisYear}
        taxForm={taxForm}
        reliefs={reliefList}
        suggestions={suggestions}
        totalRelief={total}
      >
        {reliefList.length === 0 ? (
          <EmptyState
            emoji="🏛️"
            title={t.empty_tax}
            body={t.empty_tax_hint}
          />
        ) : (
          <div className="space-y-2">
            {reliefList.map(r => (
              <TaxReliefCard
                key={r.category}
                relief={r}
                year={assessmentYear}
              />
            ))}
          </div>
        )}
      </TaxClient>
    </div>
  )
}
