'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { createClient } from '@/lib/supabase/client'
import { advanceDate, type Due, type Verdict } from '@/lib/utils/outlook'
import { todayMY } from '@/lib/utils/date'
import { ic } from '@/components/ui/icon'

const rm = (n: number) => `RM ${Math.round(n).toLocaleString('en-MY')}`

const LOOK = {
  ok:     { box: 'bg-emerald-600', icon: '✅', big: (n: string) => `够付，还剩 ${n}`,   sub: '个人户口的现金就够' },
  borrow: { box: 'bg-amber-700',   icon: '⚠️', big: (n: string) => `个人户口差 ${n}`,   sub: '要动用生意户口才够' },
  short:  { box: 'bg-red-600',     icon: '🚨', big: (n: string) => `还差 ${n}`,         sub: '连生意户口算进来也不够' },
} as const

interface Props {
  result: Verdict
  need: number
  personal: number
  business: number
  dues: Due[]
  /** Oldest date a cash balance was last known; null = never */
  asOf: string | null
  stale: boolean
}

/** One answer: is there enough cash for everything due in the next 30 days? */
export default function OutlookCard({ result, need, personal, business, dues, asOf, stale }: Props) {
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const look = LOOK[result.level]
  const today = todayMY()
  const scale = Math.max(need, personal + Math.max(0, business), 1)
  const pct = (n: number) => `${Math.max(0, (n / scale) * 100)}%`

  async function paid(d: Due) {
    setBusy(d.id)
    const patch = d.frequency === 'once' ? { status: 'completed' } : { due_date: advanceDate(d.date, d.frequency) }
    const { error } = await createClient().from('reminders').update(patch).eq('id', d.id)
    if (error) toast.error('更新失败，请再试一次')
    else toast.success(d.frequency === 'once' ? `${d.title} 已完成` : `${d.title} 已付，下次 ${patch.due_date}`)
    router.refresh()
    setBusy(null)
  }

  const row = (d: Due) => {
    const late = d.date < today
    return (
      <li key={d.id + d.date} className="flex items-center gap-3 py-2.5">
        <div className="flex-1 min-w-0">
          <p className="text-sm truncate">{d.title}</p>
          <p className={`text-xs ${late ? 'text-red-600 dark:text-red-400 font-medium' : 'text-muted-foreground'}`}>
            {ic(late ? '⏰ 过期 ' : '')}{Number(d.date.slice(5, 7))}月{Number(d.date.slice(8))}日{d.card ? ' · 按卡上欠款' : ''}
          </p>
        </div>
        <span className="text-sm font-semibold tabular-nums">{rm(d.amount)}</span>
        {d.next ? (
          <button
            onClick={() => paid(d)} disabled={busy !== null}
            className="min-w-14 h-9 px-3 rounded-full bg-emerald-600 text-white text-xs font-medium active:scale-95 transition-transform disabled:opacity-40"
          >
            {busy === d.id ? '…' : '已付'}
          </button>
        ) : <span className="min-w-14 text-center text-xs text-muted-foreground">下期</span>}
      </li>
    )
  }

  return (
    <section className="px-4 pt-4">
      <div className={`${look.box} text-white rounded-2xl p-5`}>
        <p className="text-sm opacity-90">未来 30 天要付 {rm(need)}</p>
        <p className="text-2xl font-bold mt-1">{ic(look.icon)} {look.big(rm(result.amount))}</p>
        <p className="text-sm opacity-90">{look.sub}</p>

        {/* have (personal + business) against the need marker */}
        <div className="relative mt-4 h-3 rounded-full bg-black/20" role="img"
          aria-label={`个人现金 ${rm(personal)}，生意现金 ${rm(business)}，要付 ${rm(need)}`}>
          <div className="flex h-full gap-0.5 overflow-hidden rounded-full">
            <div className="bg-white" style={{ width: pct(personal) }} />
            <div className="bg-white/50" style={{ width: pct(business) }} />
          </div>
          <div className="absolute -top-1 -bottom-1 w-0.5 bg-black" style={{ left: `min(${pct(need)}, calc(100% - 2px))` }} />
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-xs">
          <span><i className="inline-block w-2 h-2 rounded-full bg-white mr-1" />个人 {rm(personal)}</span>
          <span><i className="inline-block w-2 h-2 rounded-full bg-white/50 mr-1" />生意 {rm(business)}</span>
          <span><i className="inline-block w-0.5 h-2.5 bg-black mr-1 align-middle" />要付 {rm(need)}</span>
        </div>
        {stale && (
          <Link href="/transactions?new=1&tab=pdf" className="flex items-center justify-between gap-2 mt-4 rounded-xl bg-black/20 px-3 py-2.5 text-xs">
            <span>余额最旧停在 {asOf ? `${Number(asOf.slice(5, 7))}月${Number(asOf.slice(8))}日` : '未知日期'}，这个答案可能不准</span>
            <span className="font-semibold whitespace-nowrap">导入对账单 →</span>
          </Link>
        )}
      </div>

      {dues.length > 0 ? (
        <div className="mt-3 px-4 rounded-2xl bg-card border border-border">
          <ul className="divide-y divide-border">{dues.slice(0, 4).map(row)}</ul>
          {dues.length > 4 && (
            <details className="border-t border-border">
              <summary className="py-3 text-sm text-muted-foreground cursor-pointer">还有 {dues.length - 4} 笔</summary>
              <ul className="divide-y divide-border">{dues.slice(4).map(row)}</ul>
            </details>
          )}
        </div>
      ) : (
        <Link href="/reminders" className="block mt-3 p-4 rounded-2xl bg-card border border-border text-sm text-muted-foreground">
          还没有付款提醒。加上水电、贷款、信用卡，这里就会告诉你够不够付 →
        </Link>
      )}
    </section>
  )
}
