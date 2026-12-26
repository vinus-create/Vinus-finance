'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { createClient } from '@/lib/supabase/client'
import { advanceDate, type Due, type Verdict } from '@/lib/utils/outlook'
import { todayMY } from '@/lib/utils/date'
import { Icon, ic } from '@/components/ui/icon'
import { useLang } from '@/lib/i18n/LanguageProvider'
import { dayMonth } from '@/lib/i18n'
import type { Say } from '@/lib/i18n/say'
import type { Book } from '@/lib/utils/books'

const rm = (n: number) => `RM ${Math.round(n).toLocaleString('en-MY')}`

const looks = (L: Say, book: Book, r: Verdict) => {
  const n = rm(r.amount), shop = r.who === 'business'
  return {
    ok:     { box: 'bg-emerald-600', icon: '✅', big: L('够付，还剩 {n}', { n }), sub: book === 'business' ? L('生意户口的现金就够') : L('个人户口的现金就够') },
    borrow: { box: 'bg-amber-700', icon: '⚠️', big: shop ? L('生意户口差 {n}', { n }) : L('个人户口差 {n}', { n }), sub: shop ? L('要从个人户口放回去才够') : L('要动用生意户口才够') },
    short:  { box: 'bg-red-600', icon: '🚨', big: L('还差 {n}', { n }), sub: book === 'all' ? L('连生意户口算进来也不够') : book === 'business' ? L('生意户口的现金不够') : L('个人户口的现金不够') },
  }[r.level]
}

interface Props {
  result: Verdict
  need: number
  personal: number
  business: number
  /** Whose dues and cash these are. Without a business: personal */
  book: Book
  dues: Due[]
  /** Oldest date a cash balance was last known; null = never */
  asOf: string | null
  stale: boolean
}

/** One answer: is there enough cash for everything due in the next 30 days? */
export default function OutlookCard({ result, need, personal, business, book, dues, asOf, stale }: Props) {
  const { lang, L } = useLang()
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const look = looks(L, book, result)
  const today = todayMY()
  const scale = Math.max(need, Math.max(0, personal) + Math.max(0, business), 1)
  const pct = (n: number) => `${Math.max(0, (n / scale) * 100)}%`

  async function paid(d: Due) {
    setBusy(d.id)
    const patch = d.frequency === 'once' ? { status: 'completed' } : { due_date: advanceDate(d.date, d.frequency) }
    const { error } = await createClient().from('reminders').update(patch).eq('id', d.id)
    if (error) toast.error(L('更新失败，请再试一次'))
    else toast.success(d.frequency === 'once' ? L('{title} 已完成', { title: d.title }) : L('{title} 已付，下次 {due_date}', { title: d.title, due_date: String(patch.due_date) }))
    router.refresh()
    setBusy(null)
  }

  const row = (d: Due) => {
    const late = d.date < today
    return (
      <li key={d.id + d.date} className="flex items-center gap-3 py-2.5">
        <div className="flex-1 min-w-0">
          <p className="text-sm truncate">{book === 'all' && d.ledger === 'business' && <Icon e="🏪" className="mr-1 text-muted-foreground" />}{d.title}</p>
          <p className={`text-xs ${late ? 'text-red-600 dark:text-red-400 font-medium' : 'text-muted-foreground'}`}>
            {ic(late ? `${L('⏰ 过期')} ` : '')}{dayMonth(lang, d.date)}{d.card ? ` · ${L('按卡上欠款')}` : ''}
          </p>
        </div>
        <span className="text-sm font-semibold tabular-nums">{rm(d.amount)}</span>
        {d.next ? (
          <button
            onClick={() => paid(d)} disabled={busy !== null}
            className="min-w-14 h-9 px-3 rounded-full bg-emerald-700 text-white text-xs font-medium active:scale-95 transition-transform disabled:opacity-40"
          >
            {busy === d.id ? '…' : L('已付')}
          </button>
        ) : <span className="min-w-14 text-center text-xs text-muted-foreground">{L('下期')}</span>}
      </li>
    )
  }

  return (
    <section className="px-4 pt-4">
      <div className={`${look.box} text-white rounded-2xl p-5`}>
        <p className="text-sm">{L('未来 30 天要付 {need}', { need: rm(need) })}</p>
        <p className="text-2xl font-bold mt-1">{ic(look.icon)} {look.big}</p>
        <p className="text-sm">{look.sub}</p>

        {/* have (personal + business) against the need marker */}
        <div className="relative mt-4 h-3 rounded-full bg-black/20" role="img"
          aria-label={book === 'all' ? L('个人现金 {personal}，生意现金 {business}，要付 {need}', { personal: rm(personal), business: rm(business), need: rm(need) })
            : L('现金 {n}，要付 {need}', { n: rm(personal + business), need: rm(need) })}>
          <div className="flex h-full gap-0.5 overflow-hidden rounded-full">
            {book !== 'business' && <div className="bg-white" style={{ width: pct(personal) }} />}
            {book !== 'personal' && <div className={book === 'all' ? 'bg-white/50' : 'bg-white'} style={{ width: pct(business) }} />}
          </div>
          <div className="absolute -top-1 -bottom-1 w-0.5 bg-black" style={{ left: `min(${pct(need)}, calc(100% - 2px))` }} />
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-xs">
          {book !== 'business' && <span><i className="inline-block w-2 h-2 rounded-full bg-white mr-1" />{book === 'all' ? L('个人 {personal}', { personal: rm(personal) }) : L('现金 {n}', { n: rm(personal) })}</span>}
          {book !== 'personal' && <span><i className={`inline-block w-2 h-2 rounded-full mr-1 ${book === 'all' ? 'bg-white/50' : 'bg-white'}`} />{book === 'all' ? L('生意 {business}', { business: rm(business) }) : L('现金 {n}', { n: rm(business) })}</span>}
          <span><i className="inline-block w-0.5 h-2.5 bg-black mr-1 align-middle" />{L('要付 {need}', { need: rm(need) })}</span>
        </div>
        {stale && (
          <Link href="/transactions?new=1&tab=pdf" className="flex items-center justify-between gap-2 mt-4 rounded-xl bg-black/20 px-3 py-2.5 text-xs">
            <span>{L('余额最旧停在 {x}，这个答案可能不准', { x: asOf ? dayMonth(lang, asOf) : L('未知日期') })}</span>
            <span className="font-semibold whitespace-nowrap">{L('导入对账单 →')}</span>
          </Link>
        )}
      </div>

      {dues.length > 0 ? (
        <div className="mt-3 px-4 rounded-2xl bg-card border border-border">
          <ul className="divide-y divide-border">{dues.slice(0, 4).map(row)}</ul>
          {dues.length > 4 && (
            <details className="border-t border-border">
              <summary className="py-3 text-sm text-muted-foreground cursor-pointer">{L('还有 {n} 笔', { n: dues.length - 4 })}</summary>
              <ul className="divide-y divide-border">{dues.slice(4).map(row)}</ul>
            </details>
          )}
          <Link href="/forecast" className="flex items-center justify-between border-t border-border py-3 text-sm font-medium text-emerald-700">{L('看未来 90 天')}<span aria-hidden>→</span></Link>
        </div>
      ) : (
        <Link href="/reminders" className="block mt-3 p-4 rounded-2xl bg-card border border-border text-sm text-muted-foreground">
          {L('还没有付款提醒。加上水电、贷款、信用卡，这里就会告诉你够不够付 →')}
        </Link>
      )}
    </section>
  )
}
