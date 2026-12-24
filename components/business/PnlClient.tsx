'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ChevronLeft, ChevronRight, Download } from 'lucide-react'
import { cn } from '@/lib/utils'
import EmptyState from '@/components/ui/EmptyState'
import { COST_LINES, type CostLine, type Pnl } from '@/lib/utils/pnl'

interface Props { year: number; thisYear: number; total: Pnl; months: Pnl[]; last: string | null }

const COST_NAME: Record<CostLine, string> = {
  ads: '广告', fees: '平台费', shipping: '运费', staff: '员工', premises: '租金、水电、电话', professional: '会计、SSM', software: '软件订阅', other: '其他',
}
const rm = (n: number) => `${n < 0 ? '−' : ''}RM ${Math.abs(n).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const pct = (part: number, whole: number) => whole > 0 ? `${(part / whole * 100).toFixed(1)}%` : '—'
const BAR = 56   // px above and below the zero line

export default function PnlClient({ year, thisYear, total, months, last }: Props) {
  const [month, setMonth] = useState<number | null>(null)
  const p = month === null ? total : months[month]
  const top = Math.max(1, ...months.map(m => Math.abs(m.net)))
  const anyLoss = months.some(m => m.net < 0)

  const nav = (
    <div className="flex items-center justify-center gap-4">
      <Link href={`/business?y=${year - 1}`} aria-label="前一年" className="flex size-11 items-center justify-center rounded-full bg-card border border-border"><ChevronLeft className="size-5" /></Link>
      <p className="w-16 text-center text-base font-semibold tabular-nums">{year}</p>
      {year < thisYear
        ? <Link href={`/business?y=${year + 1}`} aria-label="后一年" className="flex size-11 items-center justify-center rounded-full bg-card border border-border"><ChevronRight className="size-5" /></Link>
        : <span className="size-11" />}
    </div>
  )

  if (total.rows === 0) return (
    <div className="px-4 pb-24 pt-4">
      {nav}
      <EmptyState emoji="🏪" title={`${year} 年没有生意交易`} body="导入公司户口的对账单，并选「商业」，这里就会算出赚了多少。" />
    </div>
  )

  const line = (name: string, value: number, strong = false) => (
    <div className={cn('flex items-baseline justify-between gap-3 py-2.5', strong && 'border-t border-border font-semibold')}>
      <span className={cn('text-sm', !strong && 'text-muted-foreground')}>{name}</span>
      <span className="text-sm tabular-nums">{rm(value)}</span>
    </div>
  )

  return (
    <div className="space-y-4 px-4 pb-24 pt-4">
      {nav}

      <section className="rounded-2xl border border-border bg-card p-4">
        <p className="text-xs text-muted-foreground">{month === null ? `${year} 年` : `${year} 年 ${month + 1} 月`}{p.net < 0 ? '亏了' : '赚了'}</p>
        <p className={cn('text-3xl font-bold tabular-nums', p.net < 0 ? 'text-red-600' : 'text-emerald-600')}>{rm(p.net)}</p>
        <p className="mt-1 text-xs text-muted-foreground">每收 RM 100，留下 RM {p.revenue > 0 ? (p.net / p.revenue * 100).toFixed(1) : '0'}</p>

        <div className="mt-4 grid grid-cols-12 gap-1" role="group" aria-label="每个月的净利，按一下看那个月">
          {months.map((m, i) => {
            const h = m.net === 0 ? 0 : Math.max(3, Math.round(Math.abs(m.net) / top * BAR))
            return (
              <button key={i} onClick={() => setMonth(month === i ? null : i)} disabled={m.rows === 0} aria-pressed={month === i}
                aria-label={`${i + 1} 月，${m.rows === 0 ? '没有交易' : rm(m.net)}`} title={m.rows === 0 ? undefined : `${i + 1} 月 ${rm(m.net)}`}
                className={cn('flex flex-col items-stretch rounded-md pt-1 disabled:opacity-40', month === i && 'bg-muted')}>
                <span className="flex items-end" style={{ height: BAR }}>{m.net > 0 && <span className="w-full rounded-t bg-emerald-500" style={{ height: h }} />}</span>
                <span className="h-px bg-border" />
                {anyLoss && <span className="flex items-start" style={{ height: BAR }}>{m.net < 0 && <span className="w-full rounded-b bg-red-500" style={{ height: h }} />}</span>}
                <span className={cn('py-1.5 text-center text-[11px] tabular-nums', month === i ? 'font-semibold' : 'text-muted-foreground')}>{i + 1}</span>
              </button>
            )
          })}
        </div>
        {month !== null && <button onClick={() => setMonth(null)} className="mt-2 h-9 w-full rounded-lg bg-muted text-xs font-medium">看全年</button>}
      </section>

      <section className="rounded-2xl border border-border bg-card px-4 py-2">
        {line('收入', p.revenue)}
        {line('进货', -p.stock)}
        <div className="flex items-baseline justify-between gap-3 border-t border-border py-2.5 font-semibold">
          <span className="text-sm">毛利 <span className="font-normal text-muted-foreground">{pct(p.gross, p.revenue)}</span></span>
          <span className="text-sm tabular-nums">{rm(p.gross)}</span>
        </div>
        {COST_LINES.filter(l => p.costs[l] !== 0).map(l => <div key={l}>{line(COST_NAME[l], -p.costs[l])}</div>)}
        <div className="flex items-baseline justify-between gap-3 border-t border-border py-2.5 font-semibold">
          <span className="text-sm">净利 <span className="font-normal text-muted-foreground">{pct(p.net, p.revenue)}</span></span>
          <span className={cn('text-sm tabular-nums', p.net < 0 ? 'text-red-600' : 'text-emerald-600')}>{rm(p.net)}</span>
        </div>
      </section>

      {p.unsorted > 0 && (
        <Link href="/tidy" className="flex items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <span>还有 {p.unsorted} 笔没有分类，分好了会更准</span><ChevronRight className="size-4 shrink-0" />
        </Link>
      )}

      {(p.outside.tax !== 0 || p.outside.loan !== 0 || p.outside.invest !== 0) && (
        <section className="rounded-2xl border border-border bg-card px-4 py-2">
          <p className="pt-2 text-xs text-muted-foreground">付了，但不算成本</p>
          {p.outside.tax !== 0 && line('所得税', -p.outside.tax)}
          {p.outside.loan !== 0 && line('还贷款', -p.outside.loan)}
          {p.outside.invest !== 0 && line('投资、储蓄', -p.outside.invest)}
        </section>
      )}

      <details className="rounded-2xl border border-border bg-card p-4 text-sm">
        <summary className="cursor-pointer font-medium">怎么算的</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-relaxed text-muted-foreground">
          <li>只算「商业」的交易，按钱进出户口的那一天算。</li>
          <li>进货在付款时就算成本，还没卖出的货也算在内，所以看全年比看单月准。</li>
          <li>Shopee、TikTok、Lazada 打进来的钱，平台通常已先扣掉佣金和运费，所以这里的平台费会偏低。</li>
          <li>还贷款里的利息其实是成本，这里没有拆开。报税请以会计的账为准。</li>
        </ul>
      </details>

      <a href={`/api/export?ledger=business&year=${year}`} className="flex h-11 items-center justify-center gap-2 rounded-xl border border-border bg-card text-sm font-medium">
        <Download className="size-4" /> 下载 {year} 年给会计（CSV）
      </a>
      {last && <p className="text-center text-[11px] text-muted-foreground">资料到 {last}</p>}
    </div>
  )
}
