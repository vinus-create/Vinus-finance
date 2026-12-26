import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getServerTranslations } from '@/lib/i18n/server'
import { businessYear } from '@/lib/utils/business-year'
import { TXN_COLUMNS } from '@/lib/utils/csv'
import { todayMY } from '@/lib/utils/date'
import { must } from '@/lib/utils/must'
import { selectAll } from '@/lib/utils/select-all'
import { taxPack, type PackInput, type PackRow } from '@/lib/utils/tax-pack'

export const maxDuration = 60

// GET /api/tax-pack?year=2026 → the texts of the year's tax pack and the list of photos that belong in it. The browser
// fetches the photos and makes the .zip (components/tax/TaxPack.tsx): a year of photos is more than Vercel sends back.
export async function GET(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const year = Number(/^20\d\d$/.exec(request.nextUrl.searchParams.get('year') ?? '')?.[0])
  if (!year) return NextResponse.json({ error: 'year?' }, { status: 400 })

  const { lang, L } = await getServerTranslations()
  const [rows, book, saved, paid, person, company] = await Promise.all([
    selectAll<PackRow>((a, b) => supabase.from('transactions').select(['id', 'receipt_url', 'tax_relief_id', ...Object.values(TXN_COLUMNS)].join(', '))
      .eq('user_id', user.id).gte('transaction_date', `${year}-01-01`).lte('transaction_date', `${year}-12-31`)
      .order('transaction_date').order('id').range(a, b) as unknown as PromiseLike<{ data: PackRow[] | null; error: unknown }>),
    businessYear(supabase, user.id, year),
    must(supabase.from('tax_reliefs').select('category, claimed_amount, linked_transaction_ids').eq('user_id', user.id).eq('assessment_year', year).order('created_at')),
    must(supabase.from('tax_payments').select('payment_type, installment, amount, payment_date').eq('user_id', user.id).eq('assessment_year', year).order('payment_type').order('installment')),
    must(supabase.from('profiles').select('full_name, tax_identification_number, tax_form_type').eq('id', user.id).maybeSingle()),
    must(supabase.from('business_profiles').select('business_name, ssm_number').eq('user_id', user.id).maybeSingle()),
  ])

  return NextResponse.json(taxPack({
    year, lang, L, today: todayMY(), rows, months: book.months, drawings: book.taken,
    saved: (saved.data ?? []) as PackInput['saved'], paid: (paid.data ?? []) as PackInput['paid'],
    person: {
      name: person.data?.full_name ?? null, taxNumber: person.data?.tax_identification_number ?? null, form: person.data?.tax_form_type ?? 'BE',
      company: company.data?.business_name || null, ssm: company.data?.ssm_number ?? null,
    },
  }))
}
