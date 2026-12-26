import { redirect } from 'next/navigation'
import Link from 'next/link'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { createClient } from '@/lib/supabase/server'
import { getCachedUser } from '@/lib/supabase/get-user'
import PageHeader from '@/components/layout/PageHeader'
import EmptyState from '@/components/ui/EmptyState'
import MissingReceipts from '@/components/receipts/MissingReceipts'
import { nowMY } from '@/lib/utils/date'
import { RECEIPTS } from '@/lib/utils/receipt'
import { getServerTranslations } from '@/lib/i18n/server'
import { must } from '@/lib/utils/must'

const COLS = 'id, merchant_name, description, amount, transaction_date, receipt_url, is_tax_deductible, tax_relief_id'

export default async function ReceiptsPage({ searchParams }: { searchParams: Promise<{ y?: string }> }) {
  const { L } = await getServerTranslations()
  const user = await getCachedUser()
  if (!user) redirect('/login')
  const supabase = await createClient()
  const thisYear = nowMY().year
  const y = Number((await searchParams).y)
  const year = y >= 2000 && y <= thisYear ? y : thisYear

  // ponytail: 300 photos a year on one page; add months when someone gets there
  const inYear = () => supabase.from('transactions').select(COLS).eq('user_id', user.id)
    .gte('transaction_date', `${year}-01-01`).lte('transaction_date', `${year}-12-31`).order('transaction_date', { ascending: false }).limit(300)
  const [{ data: kept }, { data: missing }] = await Promise.all([
    must(inYear().not('receipt_url', 'is', null)),
    must(inYear().eq('type', 'expense').is('receipt_url', null).or('is_tax_deductible.eq.true,tax_relief_id.not.is.null')),
  ])
  const paths = (kept ?? []).map(r => r.receipt_url as string)
  const { data: signed } = paths.length ? await supabase.storage.from(RECEIPTS).createSignedUrls(paths, 3600) : { data: [] }
  const url = new Map((signed ?? []).map(s => [s.path, s.signedUrl]))
  const name = (r: { merchant_name: string | null; description: string | null }) => r.merchant_name || r.description || L('（没有名字）')

  return (
    <div>
      <PageHeader title={L('单据夹')} showBack />
      <div className="space-y-4 px-4 pb-24 pt-4">
        <div className="flex items-center justify-center gap-4">
          <Link href={`/receipts?y=${year - 1}`} aria-label={L('前一年')} className="flex size-11 items-center justify-center rounded-full border border-border bg-card"><ChevronLeft className="size-5" /></Link>
          <p className="w-16 text-center text-base font-semibold tabular-nums">{year}</p>
          {year < thisYear
            ? <Link href={`/receipts?y=${year + 1}`} aria-label={L('后一年')} className="flex size-11 items-center justify-center rounded-full border border-border bg-card"><ChevronRight className="size-5" /></Link>
            : <span className="size-11" />}
        </div>

        <MissingReceipts key={year} rows={(missing ?? []).map(r => ({ id: r.id, name: name(r), amount: Number(r.amount), date: r.transaction_date }))} />

        {!kept?.length
          ? <EmptyState emoji="🗂️" title={L('{year} 年还没有单据', { year })} body={L('按 + 选「收据」拍照，照片会自动存在这里。旧的交易点开后也能加照片。')} />
          : (
            <div className="grid grid-cols-3 gap-2">
              {kept.map(r => (
                <a key={r.id} href={url.get(r.receipt_url) ?? undefined} target="_blank" rel="noreferrer" className="overflow-hidden rounded-xl border border-border bg-card">
                  <span className="relative block aspect-[3/4] bg-muted">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {url.get(r.receipt_url) && <img src={url.get(r.receipt_url) ?? undefined} alt={L('{r} 的单据', { r: name(r) })} loading="lazy" className="size-full object-cover" />}
                    {(r.is_tax_deductible || r.tax_relief_id) && <span className="absolute left-1.5 top-1.5 rounded-md bg-emerald-700 px-1.5 py-0.5 text-[11px] font-semibold text-white">{L('报税')}</span>}
                  </span>
                  <span className="block p-2">
                    <span className="block truncate text-xs font-medium">{name(r)}</span>
                    <span className="block text-[11px] tabular-nums text-muted-foreground">{r.transaction_date.slice(5).replace('-', '/')} · RM {Number(r.amount).toFixed(2)}</span>
                  </span>
                </a>
              ))}
            </div>
          )}
        <p className="text-center text-[11px] text-muted-foreground">{L('报税的单据要留 7 年，原件也请收好')}</p>
      </div>
    </div>
  )
}
