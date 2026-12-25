'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useLang } from '@/lib/i18n/LanguageProvider'
import { DATE_LOCALE, dayMonth } from '@/lib/i18n'
import { ic } from '@/components/ui/icon'
import type { Forecast, UsualMonth } from '@/lib/utils/forecast'

type View = Forecast & { cash: number; usual: UsualMonth }
const rm = (n: number) => `${n < 0 ? '−' : ''}RM ${Math.abs(Math.round(n)).toLocaleString('en-MY')}`
const W = 320, H = 150

/** One line: cash per day. Slide a finger over it to read a day. */
function Line({ view }: { view: View }) {
  const { lang, L } = useLang()
  const [at, setAt] = useState<number | null>(null)
  const { points, low } = view, n = points.length - 1
  const top = Math.max(0, ...points.map(p => p.cash)), bottom = Math.min(0, low.cash), span = top - bottom || 1
  const x = (i: number) => i / n * W, y = (v: number) => 6 + (top - v) / span * (H - 12)
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.cash).toFixed(1)}`).join('')
  const zero = y(0), lowAt = points.indexOf(low), shown = points[at ?? lowAt]
  return (
    <div>
      <p className="h-5 text-xs text-muted-foreground tabular-nums" aria-live="polite">
        {at === null ? L('最低') : ''} {dayMonth(lang, shown.date)} · <span className={shown.cash < 0 ? 'font-semibold text-red-700' : 'font-semibold text-foreground'}>{rm(shown.cash)}</span>
      </p>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full touch-pan-y" role="img" aria-label={L('现金从 {start} 到 {end}，最低 {low}', { start: rm(points[0].cash), end: rm(view.end), low: rm(low.cash) })}
        onPointerMove={e => { const b = e.currentTarget.getBoundingClientRect(); setAt(Math.max(0, Math.min(n, Math.round((e.clientX - b.left) / b.width * n)))) }}
        onPointerLeave={() => setAt(null)}>
        <clipPath id="fc-above"><rect x="0" y="0" width={W} height={zero} /></clipPath>
        <clipPath id="fc-below"><rect x="0" y={zero} width={W} height={H - zero} /></clipPath>
        {[['fc-above', 'text-emerald-600'], ['fc-below', 'text-red-600']].map(([clip, color]) => (
          <g key={clip} clipPath={`url(#${clip})`} className={color}>
            <path d={`${path}L${W} ${zero}L0 ${zero}Z`} fill="currentColor" opacity="0.12" />
            <path d={path} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          </g>
        ))}
        <line x1="0" x2={W} y1={zero} y2={zero} className="stroke-muted-foreground" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        {at !== null && <line x1={x(at)} x2={x(at)} y1="0" y2={H} className="stroke-muted-foreground" strokeDasharray="3 3" strokeWidth="1" vectorEffect="non-scaling-stroke" />}
        <circle cx={x(at ?? lowAt)} cy={y(shown.cash)} r="4.5" className={`${shown.cash < 0 ? 'fill-red-600' : 'fill-emerald-700'} stroke-background`} strokeWidth="2" />
      </svg>
      <div className="flex justify-between text-[11px] text-muted-foreground">
        {[0, 1, 2, 3].map(i => <span key={i}>{dayMonth(lang, points[Math.round(i * n / 3)].date)}</span>)}
      </div>
    </div>
  )
}

export default function ForecastClient({ days, personal, all, oldest }: { days: number; personal: View; all: View | null; oldest: string | null }) {
  const { lang, L } = useLang()
  const [both, setBoth] = useState(false)
  const v = both && all ? all : personal
  const short = v.points.find(p => p.cash < 0)
  const share = days * 12 / 365   // usual months in this time
  const line = (label: string, value: number, strong = false) => (
    <div className={`flex items-baseline justify-between gap-3 py-2.5 text-sm ${strong ? 'border-t border-border font-semibold' : ''}`}>
      <span className={strong ? '' : 'text-muted-foreground'}>{label}</span>
      <span className="tabular-nums">{rm(value)}</span>
    </div>
  )

  return (
    <div className="space-y-4 px-4 pb-24 pt-4">
      {all && (
        <div className="flex rounded-lg bg-muted p-0.5 text-xs" role="group" aria-label={L('看哪一本账')}>
          {[L('👤 个人'), L('👤 个人 + 🏪 生意')].map((label, i) => (
            <button key={i} onClick={() => setBoth(i === 1)} aria-pressed={both === (i === 1)}
              className={`h-9 flex-1 rounded-md ${both === (i === 1) ? 'bg-background font-semibold shadow-sm' : 'text-muted-foreground'}`}>{ic(label)}</button>
          ))}
        </div>
      )}

      <section className="rounded-2xl border border-border bg-card p-4">
        <p className="text-xs text-muted-foreground">{L('照现在这样过，{days} 天后大约有', { days })}</p>
        <p className={`text-3xl font-bold tabular-nums ${v.end < 0 ? 'text-red-700' : 'text-emerald-700'}`}>{rm(v.end)}</p>
        {short && <p className="mt-1 text-sm font-medium text-red-700">{L('{date} 起不够用，最多差 {gap}', { date: dayMonth(lang, short.date), gap: rm(-v.low.cash) })}</p>}
        <div className="mt-3"><Line key={String(both)} view={v} /></div>
      </section>

      <section className="rounded-2xl border border-border bg-card px-4 py-2">
        {line(L('现在的现金'), v.cash)}
        {line(L('通常会进来'), v.usual.in * share)}
        {line(L('账单、贷款、信用卡'), -v.dues)}
        {line(L('日常花费'), -v.usual.out * share)}
        {line(L('{days} 天后', { days }), v.end, true)}
      </section>

      {(oldest || v.usual.months < 3) && (
        <Link href="/transactions?new=1&tab=pdf" className="flex items-center justify-between gap-3 rounded-2xl bg-amber-50 p-4 text-sm text-amber-900">
          <span>{v.usual.months < 3 ? L('只有 {n} 个月的资料，还不太准', { n: v.usual.months }) : L('余额最旧停在 {x}，这个答案可能不准', { x: oldest ? dayMonth(lang, oldest) : L('未知日期') })}</span>
          <span className="shrink-0 font-semibold">{L('导入对账单 →')}</span>
        </Link>
      )}

      <details className="rounded-2xl border border-border bg-card px-4 py-3 text-sm">
        <summary className="cursor-pointer font-medium">{L('怎么算的')}</summary>
        <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-muted-foreground">
          <li>{L('进来的钱和日常花费，用最近 {n} 个月的平均（到 {last}）：每月进来 {in}，花掉 {out}。', { n: v.usual.months, last: v.usual.last ? new Date(`${v.usual.last}-01T00:00:00`).toLocaleDateString(DATE_LOCALE[lang], { year: 'numeric', month: 'long' }) : '—', in: rm(v.usual.in), out: rm(v.usual.out) })}</li>
          <li>{L('账单、贷款照提醒的日期和金额算；信用卡只算现在欠的。没有设提醒的账单不在里面。')}</li>
          <li>{L('转去自己的户口、投资和储蓄不算花费。')}</li>
          <li>{L('这是推算，不是保证。')}</li>
        </ul>
      </details>
    </div>
  )
}
