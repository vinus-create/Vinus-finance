'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ic } from '@/components/ui/icon'
import { useLang } from '@/lib/i18n/LanguageProvider'
import { monthName } from '@/lib/i18n'
import type { Say } from '@/lib/i18n/say'

export interface MonthMoney { key: string; personal: [number, number]; business: [number, number] }  // [in, out]

const views = (L: Say) => [['all', L('全部')], ['personal', L('👤 个人')], ['business', L('🏪 生意')]] as const
const rm = (n: number) => `RM ${Math.round(n).toLocaleString('en-MY')}`

/** 12 months, income up / spending down. Tapping a month opens it below. */
export default function MoneyChart({ months, selected }: { months: MonthMoney[]; selected: string }) {
  const { lang, L } = useLang()
  const [view, setView] = useState<'all' | 'personal' | 'business'>('all')
  const data = months.map(m => ({
    key: m.key,
    in: view === 'all' ? m.personal[0] + m.business[0] : m[view][0],
    out: view === 'all' ? m.personal[1] + m.business[1] : m[view][1],
  }))
  const max = Math.max(1, ...data.map(d => Math.max(d.in, d.out)))
  const now = data.find(d => d.key === selected)

  return (
    <section className="px-4 mt-6">
      <div className="p-4 rounded-2xl bg-card border border-border">
        <div className="flex rounded-lg bg-muted p-0.5 text-xs" role="group" aria-label={L('看哪一本账')}>
          {views(L).map(([v, label]) => (
            <button key={v} onClick={() => setView(v)} aria-pressed={view === v}
              className={`flex-1 h-9 rounded-md ${view === v ? 'bg-background font-semibold shadow-sm' : 'text-muted-foreground'}`}>
              {ic(label)}
            </button>
          ))}
        </div>

        <div className="flex gap-0.5 mt-4 h-40">
          {data.map(d => (
            <Link key={d.key} href={`/dashboard?month=${d.key}`} scroll={false} title={L('{month}：收入 {in}，支出 {out}', { month: monthName(lang, d.key), in: rm(d.in), out: rm(d.out) })}
              aria-label={L('{month}：收入 {in}，支出 {out}', { month: monthName(lang, d.key), in: rm(d.in), out: rm(d.out) })} aria-current={d.key === selected ? 'true' : undefined}
              className={`flex-1 flex flex-col rounded-md ${d.key === selected ? 'bg-muted' : ''}`}>
              <div className="flex-1 flex items-end justify-center border-b border-border">
                <div className="w-3/5 max-w-5 rounded-t bg-emerald-600 dark:bg-emerald-500" style={{ height: `${(d.in / max) * 100}%` }} />
              </div>
              <div className="flex-1 flex items-start justify-center">
                <div className="w-3/5 max-w-5 rounded-b bg-orange-600" style={{ height: `${(d.out / max) * 100}%` }} />
              </div>
              <span className={`text-center text-[11px] leading-4 ${d.key === selected ? 'font-bold' : 'text-muted-foreground'}`}>{Number(d.key.slice(5))}</span>
            </Link>
          ))}
        </div>

        {now && (
          <div className="grid grid-cols-3 gap-2 mt-3 text-center">
            <div><p className="text-xs text-muted-foreground"><i className="inline-block w-2 h-2 rounded-sm bg-emerald-600 dark:bg-emerald-500 mr-1" />{L('收入')}</p><p className="text-sm font-semibold tabular-nums">{rm(now.in)}</p></div>
            <div><p className="text-xs text-muted-foreground"><i className="inline-block w-2 h-2 rounded-sm bg-orange-600 mr-1" />{L('支出')}</p><p className="text-sm font-semibold tabular-nums">{rm(now.out)}</p></div>
            <div><p className="text-xs text-muted-foreground">{L('{month}剩下', { month: monthName(lang, now.key) })}</p><p className="text-sm font-semibold tabular-nums">{now.in < now.out ? '−' : '+'}{rm(Math.abs(now.in - now.out))}</p></div>
          </div>
        )}

        <details className="mt-3 text-xs">
          <summary className="text-muted-foreground cursor-pointer py-1">{L('看数字')}</summary>
          <table className="w-full mt-1 tabular-nums">
            <thead><tr className="text-muted-foreground text-right"><th className="text-left font-normal">{L('月份')}</th><th className="font-normal">{L('收入')}</th><th className="font-normal">{L('支出')}</th></tr></thead>
            <tbody>{data.map(d => <tr key={d.key} className="text-right"><td className="text-left py-0.5">{d.key}</td><td>{Math.round(d.in).toLocaleString('en-MY')}</td><td>{Math.round(d.out).toLocaleString('en-MY')}</td></tr>)}</tbody>
          </table>
        </details>
      </div>
    </section>
  )
}
