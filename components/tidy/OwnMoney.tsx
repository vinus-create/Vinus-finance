'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { createClient } from '@/lib/supabase/client'
import { must } from '@/lib/utils/must'
import { shortNames } from '@/lib/utils/books'
import { dayMonth } from '@/lib/i18n'
import { useLang } from '@/lib/i18n/LanguageProvider'
import type { OwnFix } from '@/lib/utils/transfer-match'
import type { Twice } from '@/lib/utils/manual-match'
import { Icon, IconTile } from '@/components/ui/icon'

export interface OwnRow { id: string; type: string; amount: number; transaction_date: string; account_name: string; to_account_name: string | null; merchant_name: string | null; description: string | null }
export type OwnPlan = OwnFix & { keep: OwnRow; drop: OwnRow[] }
/** a question may also be about one payment, typed and printed */
export type AskPlan = OwnPlan | Twice<OwnRow>

const rm = (n: number) => `RM ${Number(n).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** Every row as it was, so that one tap can put it all back. */
type Before = Array<Record<string, unknown> & { id: string; notes: string | null; receipt_url: string | null }>

async function apply(plans: AskPlan[]): Promise<Before> {
  const supabase = createClient()
  const ids = plans.flatMap(p => [p.keep, ...p.drop].map(r => r.id)), before: Before = []
  for (let i = 0; i < ids.length; i += 100) before.push(...(await must(supabase.from('transactions').select('*').in('id', ids.slice(i, i + 100)))).data as Before)
  if (before.length !== ids.length) throw new Error('a row is gone')
  const was = new Map(before.map(r => [r.id, r]))
  for (const p of plans) {
    // what I wrote on the line that goes, or its photo, moves to the one that stays
    const all = [p.keep, ...p.drop].map(r => was.get(r.id)!)
    const kept = { notes: all.find(r => r.notes)?.notes ?? null, receipt_url: all.find(r => r.receipt_url)?.receipt_url ?? null }
    await must(supabase.from('transactions').update({ ...p.patch, ...kept }).eq('id', p.keep.id))
    if (p.drop.length) await must(supabase.from('transactions').delete().in('id', p.drop.map(r => r.id)))
  }
  return before
}

async function putBack(before: Before) {
  // dedup_hash is written by the database; the rest goes back exactly as it was
  await must(createClient().from('transactions').upsert(before.map(({ dedup_hash: _, ...row }) => row)))
}

/** The part of /tidy that needs no thinking: my own money, booked twice or as if I had earned or spent it. */
export default function OwnMoney({ sure, ask }: { sure: OwnPlan[]; ask: AskPlan[] }) {
  const router = useRouter()
  const { lang, L } = useLang()
  const [busy, setBusy] = useState(false)
  const question = ask[0]

  async function run(work: () => Promise<Before | null>, said: string) {
    setBusy(true)
    try {
      const before = await work()
      toast.success(said, before ? {
        duration: 15_000,
        action: { label: L('撤销'), onClick: () => putBack(before).then(() => router.refresh(), () => toast.error(L('撤销失败，请到交易页检查'))) },
      } : undefined)
    } catch {
      toast.error(L('没有保存成功，请再试一次'))
    } finally {
      router.refresh()
      setBusy(false)
    }
  }

  const ends = (p: OwnPlan) => { const [a, b] = shortNames(p.patch.account_name, p.patch.to_account_name); return `${a || L('另一个户口')} → ${b || L('另一个户口')}` }
  const wrong = (r: OwnRow) => r.type === 'income' ? L('算成了收入') : r.type === 'expense' ? L('算成了支出') : ''
  const line = (p: OwnPlan) => (
    <li key={p.keep.id} className="flex items-center gap-3 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{ends(p)}</p>
        <p className="text-xs text-muted-foreground">{dayMonth(lang, p.keep.transaction_date)} · {p.drop.length ? L('记了 {n} 次，合成一笔', { n: p.drop.length + 1 }) : wrong(p.keep)}</p>
      </div>
      <span className="text-sm font-semibold tabular-nums">{rm(p.keep.amount)}</span>
    </li>
  )

  return (
    <section className="px-4 pt-4">
      {sure.length > 0 && (
        <div className="rounded-2xl border border-blue-200 bg-card p-4 dark:border-blue-900">
          <div className="flex items-center gap-3">
            <IconTile e="🔄" />
            <div>
              <h2 className="text-base font-bold">{L('自己的钱在搬家：{n} 笔', { n: sure.length })}</h2>
              <p className="text-xs text-muted-foreground">{L('不是赚的，也不是花的')}</p>
            </div>
          </div>
          <ul className="mt-2 divide-y divide-border">{sure.slice(0, 3).map(line)}</ul>
          {sure.length > 3 && (
            <details className="border-t border-border">
              <summary className="cursor-pointer py-2.5 text-sm text-muted-foreground">{L('还有 {n} 笔', { n: sure.length - 3 })}</summary>
              <ul className="divide-y divide-border">{sure.slice(3).map(line)}</ul>
            </details>
          )}
          <button onClick={() => run(() => apply(sure), L('改好了 {n} 笔', { n: sure.length }))} disabled={busy}
            className="mt-3 h-12 w-full rounded-xl bg-blue-600 font-semibold text-white disabled:opacity-40">
            {busy ? L('正在存…') : L('全部改好')}
          </button>
        </div>
      )}

      {question && (
        <div className="mt-3 rounded-2xl border border-border bg-card p-4">
          <p className="text-xs text-muted-foreground">{ask.length > 1 ? L('还有 {n} 题', { n: ask.length }) : L('一题')}</p>
          <h2 className="text-base font-bold">{L('这两笔是同一笔钱吗？')}</h2>
          <p className="mt-2 text-2xl font-bold tabular-nums">{rm(question.keep.amount)}</p>
          {'to_account_name' in question.patch && <p className="text-sm">{ends(question as OwnPlan)}</p>}
          <ul className="mt-2 divide-y divide-border">
            {[question.keep, ...question.drop].map(r => (
              <li key={r.id} className="flex gap-3 py-2 text-xs">
                <span className="whitespace-nowrap text-muted-foreground">{dayMonth(lang, r.transaction_date)}</span>
                <span className="flex-1">{r.merchant_name || r.description || L('（没有名字）')}</span>
                <span className="text-right text-muted-foreground">{r.type === 'income' ? '+ ' : r.type === 'expense' ? '− ' : ''}{shortNames(r.account_name || r.to_account_name, null)[0]}</span>
              </li>
            ))}
          </ul>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <button onClick={() => run(() => apply([question]), L('合成一笔了'))} disabled={busy} className="h-12 rounded-xl bg-blue-600 font-semibold text-white disabled:opacity-40">{L('是，同一笔')}</button>
            <button disabled={busy} className="h-12 rounded-xl border border-border text-sm disabled:opacity-40"
              onClick={() => run(async () => { await must(createClient().from('transactions').update({ is_duplicate_override: true }).in('id', [question.keep, ...question.drop].map(r => r.id))); return null }, L('知道了，是两笔'))}>
              {L('不是，两笔都对')}
            </button>
          </div>
        </div>
      )}
      <p className="mt-2 text-center text-xs text-muted-foreground"><Icon e="↩️" />{' '}{L('改错了可以马上撤销')}</p>
    </section>
  )
}
