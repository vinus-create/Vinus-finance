'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ChevronLeft, ChevronRight, Download } from 'lucide-react'
import { cn } from '@/lib/utils'
import EmptyState from '@/components/ui/EmptyState'
import { ic } from '@/components/ui/icon'
import { addUp, costNames, COST_LINES, type Pnl } from '@/lib/utils/pnl'
import { useLang } from '@/lib/i18n/LanguageProvider'
import { DATE_LOCALE, dayMonth, monthName } from '@/lib/i18n'
import { perShop, type Payout, type ShopMonth } from '@/lib/utils/shops'

type Sent = ShopMonth & { found: number; lost: Payout[]; waiting: boolean }
interface Props { year: number; thisYear: number; total: Pnl; months: Pnl[]; last: string | null; taken: number[]; shops: Array<Sent | null> }

const rm = (n: number) => `${n < 0 ? '−' : ''}RM ${Math.abs(n).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const whole = (n: number) => rm(Math.round(n)).replace('.00', '')
const share = (s: { sold: number; kept: number }) => s.sold > 0 ? Math.max(0, Math.min(100, Math.round(s.kept / s.sold * 100))) : 0
const pct = (part: number, whole: number) => whole > 0 ? `${(part / whole * 100).toFixed(1)}%` : '—'
const BAR = 56   // px above and below the zero line

export default function PnlClient({ year, thisYear, total, months, last, taken, shops }: Props) {
  const { lang, L } = useLang()
  const [month, setMonth] = useState<number | null>(null)
  const p = month === null ? total : months[month]
  // Where the profit went. Only months with a bank statement: what was taken in the others is not known yet
  const known = months.flatMap((m, i) => (month === null || month === i) && m.rows > 0 && !m.estimated ? [i] : [])
  const k = addUp(known.map(i => months[i])), out = known.reduce((s, i) => s + taken[i], 0)
  const kept = k.net - k.outside.tax - k.outside.loan - k.outside.invest + k.outside.borrowed - out
  const top = Math.max(1, ...months.map(m => Math.abs(m.net)))
  const anyLoss = months.some(m => m.net < 0)
  const sent = shops.filter(s => s !== null)
  const waiting = shops.flatMap((s, i) => s?.waiting ? [i] : [])
  const checked = sent.filter(s => !s.waiting)
  const lost = checked.flatMap(s => s.lost), ticked = checked.reduce((n, s) => n + s.found, 0)
  const platforms = perShop(month === null ? sent : [shops[month]])

  const nav = (
    <div className="flex items-center justify-center gap-4">
      <Link href={`/business?y=${year - 1}`} aria-label={L('前一年')} className="flex size-11 items-center justify-center rounded-full bg-card border border-border"><ChevronLeft className="size-5" /></Link>
      <p className="w-16 text-center text-base font-semibold tabular-nums">{year}</p>
      {year < thisYear
        ? <Link href={`/business?y=${year + 1}`} aria-label={L('后一年')} className="flex size-11 items-center justify-center rounded-full bg-card border border-border"><ChevronRight className="size-5" /></Link>
        : <span className="size-11" />}
    </div>
  )

  if (total.rows === 0) return (
    <div className="px-4 pb-24 pt-4">
      {nav}
      <EmptyState emoji="🏪" title={L('{year} 年没有生意交易', { year })} body={L('导入公司户口的对账单，并选「生意」，这里就会算出赚了多少。')} />
    </div>
  )

  const line = (name: string, value: number, strong = false) => (
    <div className={cn('flex items-baseline justify-between gap-3 py-2.5', strong && 'border-t border-border font-semibold')}>
      <span className={cn('text-sm', !strong && 'text-muted-foreground')}>{name}</span>
      <span className="text-sm tabular-nums">{rm(value)}</span>
    </div>
  )

  const when = new Date(year, month ?? 0).toLocaleDateString(DATE_LOCALE[lang], { year: 'numeric', ...(month !== null && { month: 'long' }) })
  const name = (i: number) => monthName(lang, `${year}-${String(i + 1).padStart(2, '0')}`)

  return (
    <div className="space-y-4 px-4 pb-24 pt-4">
      {nav}

      <section className="rounded-2xl border border-border bg-card p-4">
        <p className="text-xs text-muted-foreground">{p.net < 0 ? L('{when}亏了', { when }) : L('{when}赚了', { when })}</p>
        <p className={cn('text-3xl font-bold tabular-nums', p.net < 0 ? 'text-red-600' : 'text-emerald-700')}>{rm(p.net)}</p>
        <p className="mt-1 text-xs text-muted-foreground">{L('每收 RM 100，留下 RM {x}', { x: p.revenue > 0 ? (p.net / p.revenue * 100).toFixed(1) : '0' })}</p>

        <div className="mt-4 grid grid-cols-12 gap-1" role="group" aria-label={L('每个月的净利，按一下看那个月')}>
          {months.map((m, i) => {
            const h = m.net === 0 ? 0 : Math.max(3, Math.round(Math.abs(m.net) / top * BAR))
            return (
              <button key={i} onClick={() => setMonth(month === i ? null : i)} disabled={m.rows === 0} aria-pressed={month === i}
                aria-label={`${name(i)}: ${m.rows === 0 ? L('没有交易') : rm(m.net)}`} title={m.rows === 0 ? undefined : `${name(i)} ${rm(m.net)}`}
                className={cn('flex flex-col items-stretch rounded-md pt-1 disabled:opacity-40', month === i && 'bg-muted')}>
                <span className="flex items-end" style={{ height: BAR }}>{m.net > 0 && <span className={cn('w-full rounded-t', m.estimated ? 'border-2 border-b-0 border-emerald-600 bg-emerald-50' : 'bg-emerald-600')} style={{ height: h }} />}</span>
                <span className="h-px bg-border" />
                {anyLoss && <span className="flex items-start" style={{ height: BAR }}>{m.net < 0 && <span className={cn('w-full rounded-b', m.estimated ? 'border-2 border-t-0 border-red-600 bg-red-50' : 'bg-red-600')} style={{ height: h }} />}</span>}
                <span className={cn('py-1.5 text-center text-[11px] tabular-nums', month === i ? 'font-semibold' : 'text-muted-foreground')}>{i + 1}</span>
              </button>
            )
          })}
        </div>
        {month !== null && <button onClick={() => setMonth(null)} className="mt-2 h-9 w-full rounded-lg bg-muted text-xs font-medium">{L('看全年')}</button>}
      </section>

      {waiting.length > 0 && (
        <Link href="/transactions?new=1&tab=pdf" className="block rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <p>{L('{months}还没有公司户口的对账单（空心的柱子）。进货先用货品成本估；租金和其他费用还没算，真正会少一点。', { months: new Intl.ListFormat(DATE_LOCALE[lang]).format(waiting.map(name)) })}</p>
          <p className="mt-1 font-semibold">{L('导入对账单 →')}</p>
        </Link>
      )}

      <section className="rounded-2xl border border-border bg-card px-4 py-2">
        {line(L('收入'), p.revenue)}
        {line(p.estimated && month !== null ? L('进货（估算）') : L('进货'), -p.stock)}
        <div className="flex items-baseline justify-between gap-3 border-t border-border py-2.5 font-semibold">
          <span className="text-sm">{L('毛利')}{' '}<span className="font-normal text-muted-foreground">{pct(p.gross, p.revenue)}</span></span>
          <span className="text-sm tabular-nums">{rm(p.gross)}</span>
        </div>
        {COST_LINES.filter(l => p.costs[l] !== 0).map(l => <div key={l}>{line(costNames(L)[l], -p.costs[l])}</div>)}
        <div className="flex items-baseline justify-between gap-3 border-t border-border py-2.5 font-semibold">
          <span className="text-sm">{L('净利')}{' '}<span className="font-normal text-muted-foreground">{pct(p.net, p.revenue)}</span></span>
          <span className={cn('text-sm tabular-nums', p.net < 0 ? 'text-red-600' : 'text-emerald-700')}>{rm(p.net)}</span>
        </div>
      </section>

      {known.length > 0 && kept !== k.net && (
        <section className="rounded-2xl border border-border bg-card px-4 py-2">
          <h2 className="pt-2 text-sm font-semibold">{L('赚的钱去了哪里')}</h2>
          {waiting.length > 0 && month === null && <p className="text-xs text-muted-foreground">{L('只算有对账单的月份：{months}', { months: known.length > 1 ? `${name(known[0])} – ${name(known[known.length - 1])}` : name(known[0]) })}</p>}
          {line(L('净利'), k.net)}
          {out !== 0 && line(out > 0 ? L('拿给自己') : L('你放回'), -out)}
          {k.outside.tax !== 0 && line(L('所得税'), -k.outside.tax)}
          {k.outside.loan !== 0 && line(L('还贷款'), -k.outside.loan)}
          {k.outside.invest !== 0 && line(L('投资、储蓄'), -k.outside.invest)}
          {k.outside.borrowed !== 0 && line(L('平台借给你的钱'), k.outside.borrowed)}
          <div className="flex items-baseline justify-between gap-3 border-t border-border py-2.5 font-semibold">
            <span className="text-sm">{kept < 0 ? L('用掉的比赚的多') : L('留在生意')}</span>
            <span className={cn('text-sm tabular-nums', kept < 0 && 'text-red-600')}>{rm(kept)}</span>
          </div>
          <p className="pb-2 text-xs text-muted-foreground">{L('拿给自己的钱不是成本，所以不会让净利变少。')}</p>
        </section>
      )}

      {p.unsorted > 0 && (
        <Link href="/tidy" className="flex items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <span>{L('还有 {unsorted} 笔没有分类，分好了会更准', { unsorted: p.unsorted })}</span><ChevronRight className="size-4 shrink-0" />
        </Link>
      )}

      {platforms.length > 0 && (
        <section className="rounded-2xl border border-border bg-card p-4">
          <h2 className="text-sm font-semibold">{L('平台扣完，剩多少')}</h2>
          <ul className="mt-3 space-y-3">
            {platforms.map(s => (
              <li key={s.name}>
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span>{s.name}</span>
                  <span className="tabular-nums"><span className="font-semibold">{whole(s.kept)}</span>{' '}<span className="text-xs text-muted-foreground">/ {whole(s.sold)}</span></span>
                </div>
                <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-muted" role="img" aria-label={L('卖 RM 100，剩 RM {x}', { x: share(s) })}>
                  <div className="h-full rounded-full bg-emerald-600" style={{ width: `${share(s)}%` }} />
                </div>
                <p className="mt-1 text-xs text-muted-foreground">{L('卖 RM 100，剩 RM {x}', { x: share(s) })}</p>
              </li>
            ))}
          </ul>
        </section>
      )}

      {checked.length > 0 && (lost.length === 0
        ? <p className="rounded-2xl border border-border bg-card p-4 text-sm">{ic(L('✅ 平台汇出的 {n} 笔钱，户口都收到了', { n: ticked }))}</p>
        : (
          <details className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            <summary className="cursor-pointer font-medium">{L('平台说汇了，户口里找不到：{n} 笔，{x}', { n: lost.length, x: rm(lost.reduce((s, x) => s + x[2], 0)) })}</summary>
            <ul className="mt-2 space-y-1 text-xs tabular-nums">
              {lost.map(([day, shop, amount], i) => <li key={i} className="flex justify-between gap-3"><span>{dayMonth(lang, day)} · {shop}</span><span>{rm(amount)}</span></li>)}
            </ul>
            <p className="mt-2 text-xs">{L('多数是那几天的对账单还没导入，或者钱进了别的户口。另外 {n} 笔都对上了。', { n: ticked })}</p>
          </details>
        ))}

      <details className="rounded-2xl border border-border bg-card p-4 text-sm">
        <summary className="cursor-pointer font-medium">{L('怎么算的')}</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-relaxed text-muted-foreground">
          <li>{L('只算「生意」的交易，按钱进出户口的那一天算。')}</li>
          <li>{L('进货在付款时就算成本，还没卖出的货也算在内，所以看全年比看单月准。')}</li>
          {sent.length > 0 ? <>
            <li>{L('平台的收入和扣费来自 HQ 的每月结算（每月 5 日更新），按平台放款的月份算，外币用当月平均汇率。广告包括联盟佣金。')}</li>
            <li>{L('平台汇进银行的钱不再算一次收入。里面夹着的平台贷款也不算。')}</li>
          </> : <li>{L('Shopee、TikTok、Lazada 打进来的钱，平台通常已先扣掉佣金和运费，所以这里的平台费会偏低。')}</li>}
          <li>{L('还贷款里的利息其实是成本，这里没有拆开。报税请以会计的账为准。')}</li>
        </ul>
      </details>

      <a href={`/api/export?ledger=business&year=${year}`} className="flex h-11 items-center justify-center gap-2 rounded-xl border border-border bg-card text-sm font-medium">
        <Download className="size-4" />{' '}{L('下载 {year} 年给会计（CSV）', { year })}
      </a>
      {last && <p className="text-center text-[11px] text-muted-foreground">
        {sent.length ? L('银行资料到 {last}，平台结算到 {month}', { last: dayMonth(lang, last), month: name(shops.findLastIndex(s => s !== null)) }) : L('资料到 {last}', { last })}
      </p>}
    </div>
  )
}
