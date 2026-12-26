import Link from 'next/link'
import { monthName, type LangCode } from '@/lib/i18n'
import type { Say } from '@/lib/i18n/say'

/** moved: money that came from the other book (stands on the income) or went there (hangs under the spending) */
export interface MonthMoney { key: string; in: number; out: number; movedIn: number; movedOut: number }

const rm = (n: number) => `RM ${Math.round(n).toLocaleString('en-MY')}`

/** 12 months, money in up, money out down. Tapping a month opens it above. */
export default function MoneyChart({ months, selected, moved, lang, L }: { months: MonthMoney[]; selected: string; moved: { in: string; out: string }; lang: LangCode; L: Say }) {
  const max = Math.max(1, ...months.map(d => Math.max(d.in + d.movedIn, d.out + d.movedOut)))
  const h = (n: number) => ({ height: `${n / max * 100}%` })
  const crosses = [months.some(d => d.movedIn > 0) && moved.in, months.some(d => d.movedOut > 0) && moved.out].filter((x): x is string => !!x)
  const says = (d: MonthMoney) => [
    L('{month}：收入 {in}，支出 {out}', { month: monthName(lang, d.key), in: rm(d.in), out: rm(d.out) }),
    d.movedIn > 0 && `${moved.in} ${rm(d.movedIn)}`, d.movedOut > 0 && `${moved.out} ${rm(d.movedOut)}`].filter(Boolean).join(L('，'))

  return (
    <section className="mx-4 mt-3 rounded-2xl border border-border bg-card p-4">
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span><i className="mr-1 inline-block size-2 rounded-sm bg-emerald-600" />{L('收入')}</span>
        <span><i className="mr-1 inline-block size-2 rounded-sm bg-orange-600" />{L('支出')}</span>
        {crosses.map(c => <span key={c}><i className="mr-1 inline-block size-2 rounded-sm bg-blue-600" />{c}</span>)}
      </div>
      <div className="mt-3 flex h-40 gap-0.5">
        {months.map(d => (
          <Link key={d.key} href={`/dashboard?month=${d.key}`} scroll={false} title={says(d)} aria-label={says(d)} aria-current={d.key === selected ? 'true' : undefined}
            className={`flex flex-1 flex-col rounded-md ${d.key === selected ? 'bg-muted' : ''}`}>
            <div className="flex flex-1 flex-col items-center justify-end border-b border-border">
              {d.movedIn > 0 && <div className="mb-0.5 w-3/5 max-w-5 rounded-t bg-blue-600" style={h(d.movedIn)} />}
              <div className={`w-3/5 max-w-5 bg-emerald-600 ${d.movedIn > 0 ? '' : 'rounded-t'}`} style={h(d.in)} />
            </div>
            <div className="flex flex-1 flex-col items-center">
              <div className={`w-3/5 max-w-5 bg-orange-600 ${d.movedOut > 0 ? '' : 'rounded-b'}`} style={h(d.out)} />
              {d.movedOut > 0 && <div className="mt-0.5 w-3/5 max-w-5 rounded-b bg-blue-600" style={h(d.movedOut)} />}
            </div>
            <span className={`text-center text-[11px] leading-4 ${d.key === selected ? 'font-bold' : 'text-muted-foreground'}`}>{Number(d.key.slice(5))}</span>
          </Link>
        ))}
      </div>
      <details className="mt-3 text-xs">
        <summary className="cursor-pointer py-1 text-muted-foreground">{L('看数字')}</summary>
        <table className="mt-1 w-full tabular-nums">
          <thead><tr className="text-right text-muted-foreground"><th className="text-left font-normal">{L('月份')}</th><th className="font-normal">{L('收入')}</th><th className="font-normal">{L('支出')}</th>{crosses.map(c => <th key={c} className="font-normal">{c}</th>)}</tr></thead>
          <tbody>{months.map(d => (
            <tr key={d.key} className="text-right">
              <td className="py-0.5 text-left">{d.key}</td>
              {[d.in, d.out, ...(crosses.includes(moved.in) ? [d.movedIn] : []), ...(crosses.includes(moved.out) ? [d.movedOut] : [])].map((n, i) => <td key={i}>{Math.round(n).toLocaleString('en-MY')}</td>)}
            </tr>
          ))}</tbody>
        </table>
      </details>
    </section>
  )
}
