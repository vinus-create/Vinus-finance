import Link from 'next/link'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { ic } from '@/components/ui/icon'
import type { Say } from '@/lib/i18n/say'
import { shortNames, type Book, type WhereItWent as Flow } from '@/lib/utils/books'

const rm = (n: number) => `RM ${Math.round(Math.abs(n)).toLocaleString('en-MY')}`

/** One month as a picture: what the shop earned, what it cost, what I took home, and where that went. */
export default function WhereItWent({ flow: f, month, book, hasBusiness, missing, L }: { flow: Flow; month: string; book: Book; hasBusiness: boolean; missing: { business: string[]; personal: string[] }; L: Say }) {
  const taken = Math.max(0, f.toMe), back = Math.max(0, -f.toMe)

  const box = (name: string, own: { in: number; out: number; left: number }, fromOther: number, toOther: number, words: { from: string; to: string }, notYet: string[]) => {
    const all = Math.max(own.in + fromOther, own.out + toOther, 1)
    const parts = [
      { key: 'out', text: L('花掉'), n: own.out, colour: 'bg-orange-600' },
      { key: 'moved', text: words.to, n: toOther, colour: 'bg-blue-600' },
      { key: 'left', text: L('剩下'), n: Math.max(0, own.left), colour: 'bg-emerald-600' },
    ].filter(p => p.n > 0)
    return (
      <div>
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-sm font-semibold">{ic(name)}</p>
          <p className="text-sm text-muted-foreground">{L('进来')}{' '}<span className="text-lg font-bold text-foreground tabular-nums">{rm(own.in + fromOther)}</span></p>
        </div>
        {fromOther > 0 && own.in > 0 && <p className="text-right text-xs text-muted-foreground tabular-nums">{words.from} {rm(fromOther)} + {L('其他')} {rm(own.in)}</p>}
        <div className="mt-2 flex h-7 gap-0.5 overflow-hidden rounded-lg bg-muted" role="img" aria-label={parts.map(p => `${p.text} ${rm(p.n)}`).join(L('，'))}>
          {parts.map(p => <div key={p.key} className={p.colour} style={{ width: `${p.n / all * 100}%` }} />)}
        </div>
        <ul className="mt-2 grid grid-cols-3 gap-2">
          {parts.map(p => (
            <li key={p.key}>
              <p className="flex items-center gap-1 text-xs text-muted-foreground"><i className={`inline-block size-2 shrink-0 rounded-sm ${p.colour}`} />{p.text}</p>
              <p className="text-sm font-semibold tabular-nums">{rm(p.n)}</p>
            </li>
          ))}
        </ul>
        {(notYet.length > 0 || (own.in === 0 && own.out === 0 && fromOther + toOther > 0)) && (
          <Link href="/transactions?new=1&tab=pdf" className="mt-2 flex items-center justify-between gap-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-400">
            <span>{notYet.length > 0 ? L('不完整，还没导入：{names}', { names: notYet.map(n => shortNames(n, null)[0]).join(L('、')) }) : L('没有花费记录，导入对账单才看得到花在哪里')}</span><span aria-hidden>→</span>
          </Link>
        )}
        {own.left < 0 && <p className="mt-2 text-xs font-medium text-red-600 dark:text-red-400">{L('比进来的多用了 {n}', { n: rm(own.left) })}</p>}
      </div>
    )
  }

  const crossing = f.toMe !== 0 && hasBusiness && book === 'all'
  return (
    <section className="mx-4 mt-4 rounded-2xl border border-border bg-card p-4">
      <h2 className="mb-3 text-base font-bold">{L('{month}，钱去了哪里', { month })}</h2>
      {book !== 'personal' && hasBusiness && box(L('🏪 生意'), f.business, back, taken, { from: L('你放回'), to: L('拿给自己') }, missing.business)}
      {crossing && (
        <p className="my-3 flex justify-center">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-600 px-4 py-1.5 text-sm font-semibold text-white tabular-nums">
            {taken ? <ArrowDown className="size-4" aria-hidden /> : <ArrowUp className="size-4" aria-hidden />}{taken ? L('拿给自己 {n}', { n: rm(taken) }) : L('放回生意 {n}', { n: rm(back) })}
          </span>
        </p>
      )}
      {!crossing && book === 'all' && hasBusiness && <hr className="my-4 border-border" />}
      {(book !== 'business' || !hasBusiness) && box(hasBusiness ? L('👤 个人') : L('这个月'), f.personal, taken, back, { from: L('从生意'), to: L('放回生意') }, missing.personal)}
    </section>
  )
}
