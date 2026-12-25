'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { createClient } from '@/lib/supabase/client'
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES } from '@/lib/constants/categories'
import { getCategoryLabel } from '@/lib/utils/category-i18n'
import { useCustomCategories } from '@/lib/hooks/useCustomCategories'
import { useLang } from '@/lib/i18n/LanguageProvider'
import { groupRows, suggest, tidyPatch, OWN_TRANSFER, type TidyPatch, type TidyRow } from '@/lib/utils/tidy'
import EmptyState from '@/components/ui/EmptyState'
import { Icon, IconTile, ic } from '@/components/ui/icon'

const FIRST: Record<string, string[]> = {
  'expense|business': ['stock_purchase', 'advertising', 'platform_fee', 'shipping', 'staff_salary', 'professional_fee', 'subscription'],
  'expense|personal': ['restaurant', 'grocery', 'shopee', 'household', 'medical', 'entertainment', 'loan_repayment'],
  'income|business': ['marketplace_payout', 'sales', 'service_income', 'commission', 'refund', 'business_income', 'cashback'],
  'income|personal': ['salary', 'gift', 'refund', 'cashback', 'reimbursement', 'interest', 'commission'],
}
// Too vague to become a rule: "payment" would match half a statement.
const VAGUE = /^(payment|transfer|(instant|fund|online|duitnow|ibg) ?(transfer|payment)?|purchase|bank)$/

const rm = (n: number) => `RM ${Math.round(n).toLocaleString('en-MY')}`

/** Write each row's patch, one request per distinct patch (ids go in the URL, so 100 at a time). */
async function writePatches(rows: TidyRow[], patchOf: (r: TidyRow) => TidyPatch) {
  const supabase = createClient()
  const byPatch = new Map<string, string[]>()
  for (const r of rows) {
    const k = JSON.stringify(patchOf(r))
    byPatch.set(k, [...(byPatch.get(k) ?? []), r.id])
  }
  for (const [patch, ids] of byPatch) {
    for (let i = 0; i < ids.length; i += 100) {
      const { error } = await supabase.from('transactions').update(JSON.parse(patch)).in('id', ids.slice(i, i + 100))
      if (error) throw new Error(error.message)
    }
  }
}
const original = (r: TidyRow): TidyPatch => ({
  type: r.type, expense_category: r.expense_category, income_category: r.income_category,
  account_name: r.account_name, to_account_name: r.to_account_name,
})

export default function TidyClient({ rows, ownNames }: { rows: TidyRow[]; ownNames: string[] }) {
  const router = useRouter()
  const { lang, L } = useLang()
  const customCats = useCustomCategories()
  const [done, setDone] = useState<Set<string>>(new Set())        // row ids
  const [skipped, setSkipped] = useState<Set<string>>(new Set())  // group ids
  const [remember, setRemember] = useState(true)
  const [showAll, setShowAll] = useState(false)
  const [busy, setBusy] = useState(false)

  const total = useMemo(() => groupRows(rows).length, [rows])
  const groups = useMemo(() => groupRows(rows.filter(r => !done.has(r.id))), [rows, done])
  const queue = groups.filter(g => !skipped.has(`${g.type}|${g.key}`))
  const g = queue[0]

  if (!g) {
    return (
      <EmptyState
        emoji={groups.length ? '👌' : '🎉'}
        title={groups.length ? L('跳过了 {n} 组', { n: groups.length }) : L('全部整理好了')}
        body={groups.length ? L('想起来是什么了，再回来归类') : L('以后导入会照你的选择自动归类')}
        action={
          <div className="flex gap-2">
            {groups.length > 0 && <button onClick={() => setSkipped(new Set())} className="h-11 px-5 rounded-xl border border-border text-sm">{L('再看一次')}</button>}
            <Link href="/dashboard" onClick={() => router.refresh()} className="h-11 px-5 rounded-xl bg-emerald-700 text-white text-sm flex items-center">{L('回首页')}</Link>
          </div>
        }
      />
    )
  }

  const id = `${g.type}|${g.key}`
  const canRemember = g.key.length >= 5 && !VAGUE.test(g.key)
  const hint = suggest(g, ownNames)
  const all = [
    { value: OWN_TRANSFER, icon: '🔄', label: L('自己的钱') },
    ...(g.type === 'expense' ? EXPENSE_CATEGORIES : INCOME_CATEGORIES)
      .filter(c => !c.value.startsWith('other_'))
      .map(c => ({ value: c.value as string, icon: c.icon, label: getCategoryLabel(c.value, g.type, lang) })),
    ...customCats.filter(c => c.kind === g.type).map(c => ({ value: c.slug, icon: c.icon, label: c.label })),
  ]
  const first = [...new Set([...(hint ? [hint] : []), OWN_TRANSFER, ...FIRST[`${g.type}|${g.business ? 'business' : 'personal'}`]])].slice(0, 8)
  const tiles = showAll ? all : first.map(v => all.find(c => c.value === v)!).filter(Boolean)

  function next(rowsDone: TidyRow[]) {
    setDone(prev => new Set([...prev, ...rowsDone.map(r => r.id)]))
    setShowAll(false)
    setRemember(true)
  }

  async function pick(slug: string, label: string) {
    setBusy(true)
    const picked = g.rows
    try {
      await writePatches(picked, r => tidyPatch(r, slug))
      let ruleId: string | null = null
      if (remember && canRemember) {
        const supabase = createClient()
        const { data: { user } } = await supabase.auth.getUser()
        const { data } = await supabase.from('category_rules')
          .insert({ user_id: user!.id, pattern: g.key, category: slug, match_field: 'any', priority: 1 })
          .select('id').single()
        ruleId = data?.id ?? null
      }
      next(picked)
      toast.success(L('{n} 笔 → {label}', { n: picked.length, label }), {
        duration: 8000,
        action: {
          label: L('撤销'),
          onClick: async () => {
            try {
              await writePatches(picked, original)
              if (ruleId) await createClient().from('category_rules').delete().eq('id', ruleId)
              setDone(prev => { const s = new Set(prev); picked.forEach(r => s.delete(r.id)); return s })
            } catch { toast.error(L('撤销失败，请到交易页检查')) }
          },
        },
      })
    } catch {
      toast.error(L('没有保存成功，请再试一次'))
    } finally {
      setBusy(false)
    }
  }

  const line = (r: TidyRow) => (
    <li key={r.id} className="flex justify-between gap-3 py-1.5 text-xs">
      <span className="text-muted-foreground whitespace-nowrap">{r.transaction_date}</span>
      <span className="flex-1 truncate">{r.description || r.merchant_name}</span>
      <span className="tabular-nums">{Number(r.amount).toFixed(2)}</span>
    </li>
  )

  return (
    <div className="px-4 pt-4 pb-6">
      <div className="h-1.5 rounded-full bg-muted overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={total - groups.length}>
        <div className="h-full bg-emerald-600 transition-all" style={{ width: `${((total - groups.length) / total) * 100}%` }} />
      </div>
      <p className="text-xs text-muted-foreground mt-2">{L('还有 {n} 组，从金额最大的开始', { n: queue.length })}</p>

      <div className="mt-4 p-5 rounded-2xl bg-card border border-border">
        <p className="text-xs text-muted-foreground">
          {g.type === 'expense' ? L('钱出去') : L('钱进来')} · {ic(g.business ? L('🏪 生意') : L('👤 个人'))}{' '}{L('· {n} 笔', { n: g.rows.length })}
        </p>
        <h2 className="text-lg font-semibold mt-1 break-words">{L(g.name)}</h2>
        <p className={`text-3xl font-bold tabular-nums ${g.type === 'income' ? 'text-emerald-700' : ''}`}>{rm(g.total)}</p>
        <ul className="mt-3 divide-y divide-border">{g.rows.slice(0, 2).map(line)}</ul>
        {g.rows.length > 2 && (
          <details>
            <summary className="py-1.5 text-xs text-muted-foreground cursor-pointer">{L('看全部 {n} 笔', { n: g.rows.length })}</summary>
            <ul className="divide-y divide-border">{g.rows.slice(2).map(line)}</ul>
          </details>
        )}
      </div>

      <p className="text-sm font-semibold mt-5 mb-2">{L('这是什么钱？')}</p>
      <div className="grid grid-cols-4 gap-2">
        {tiles.map(c => (
          <button key={c.value} onClick={() => pick(c.value, c.label)} disabled={busy}
            className={`min-h-20 p-2 rounded-xl border flex flex-col items-center justify-center gap-1 active:scale-95 transition-transform disabled:opacity-40 ${
              c.value === hint ? 'border-emerald-600 border-2 bg-emerald-50 dark:bg-emerald-950/40' : 'border-border bg-card'}`}>
            <IconTile e={c.icon} />
            <span className="text-[11px] leading-tight text-center">{ic(c.label)}</span>
            {c.value === hint && <span className="text-[11px] text-emerald-700 dark:text-emerald-400">{L('看起来是')}</span>}
          </button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground mt-2"><Icon e="🔄" />{' '}{L('自己的钱：提给自己、还卡、转去另一个户口，不算收入也不算支出，户口余额不变。')}</p>

      {canRemember && (
        <label className="flex items-center gap-2 mt-4 text-sm">
          <input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} className="w-5 h-5 accent-emerald-600" />
          {L('以后有「{key}」都这样归类', { key: g.key })}
        </label>
      )}

      <div className="grid grid-cols-2 gap-3 mt-4">
        <button onClick={() => setShowAll(v => !v)} className="h-11 rounded-xl border border-border text-sm">{showAll ? L('收起') : L('更多类别')}</button>
        <button onClick={() => { setSkipped(prev => new Set(prev).add(id)); setShowAll(false); setRemember(true) }} disabled={busy}
          className="h-11 rounded-xl border border-border text-sm">{L('先跳过')}</button>
      </div>
    </div>
  )
}
