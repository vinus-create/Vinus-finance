'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { toast } from 'sonner'
import { EXPENSE_CATEGORIES } from '@/lib/constants/categories'
import { getCategoryLabel } from '@/lib/utils/category-i18n'
import { useCustomCategories } from '@/lib/hooks/useCustomCategories'
import { useLang } from '@/lib/i18n/LanguageProvider'
import { useBatchEdit } from '@/lib/contexts/BatchEditContext'
import { Icon, IconTile, ic } from '@/components/ui/icon'
import { removeReceipts } from '@/lib/utils/receipt'
import { must } from '@/lib/utils/must'

export default function BatchEditToolbar({ hasTxns }: { hasTxns: boolean }) {
  const { active, selected, toggleActive } = useBatchEdit()
  const { lang, L } = useLang()
  const router = useRouter()
  const customCats = useCustomCategories('expense')
  const [picking, setPicking] = useState(false)
  const [busy, setBusy] = useState(false)
  const count = selected.size

  const options = [
    ...EXPENSE_CATEGORIES.map(c => ({ value: c.value as string, icon: c.icon, label: getCategoryLabel(c.value, 'expense', lang) })),
    ...customCats.map(c => ({ value: c.slug, icon: c.icon, label: c.label })),
  ]

  async function applyLedger(ledger: 'personal' | 'business', label: string) {
    setBusy(true)
    try {
      const { data, error } = await createClient().from('transactions').update({ ledger }).in('id', [...selected]).neq('type', 'transfer').select('id')
      if (error) { toast.error(L('更新失败')); return }
      toast.success(L('{n} 笔 → {label}', { n: data?.length ?? 0, label }))
      setPicking(false)
      toggleActive()
      router.refresh()
    } finally {
      setBusy(false)
    }
  }

  async function applyCategory(slug: string) {
    setBusy(true)
    try {
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return
      // Money that left an account but was taken for my own money moving becomes spending, when I say so. Income stays income.
      const ids = [...selected], mine = () => supabase.from('transactions').select('id').eq('user_id', user.id).in('id', ids)
      const { data: moved } = await must(mine().eq('type', 'transfer').neq('account_name', ''))
      if (moved?.length && !confirm(L('其中 {n} 笔现在是「自己的钱搬家」，不算花费。改成花费？', { n: moved.length }))) return
      const spent = await must(supabase.from('transactions').update({ expense_category: slug }).eq('user_id', user.id).eq('type', 'expense').in('id', ids).select('id'))
      const turned = !moved?.length ? null : await must(supabase.from('transactions')
        .update({ type: 'expense', expense_category: slug, income_category: null, to_account_name: null, is_duplicate_override: true })      // override: /tidy does not ask about it again
        .eq('user_id', user.id).eq('type', 'transfer').in('id', moved.map(m => m.id)).select('id'))
      const done = (spent.data?.length ?? 0) + (turned?.data?.length ?? 0), rest = count - done
      toast.success(`${L('已更新 {x} 笔为该分类', { x: done })}${rest ? L('，{n} 笔是进账，没有改', { n: rest }) : ''}`)
      setPicking(false)
      toggleActive()
      router.refresh()
    } catch {
      toast.error(L('更新失败'))
    } finally {
      setBusy(false)
    }
  }

  async function del() {
    if (!confirm(L('确定删除选中的 {n} 笔交易？余额会自动回冲，此操作不可撤销。', { n: count }))) return
    setBusy(true)
    try {
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return
      const { data, error } = await supabase
        .from('transactions')
        .delete()
        .eq('user_id', user.id)
        .in('id', [...selected])
        .select('receipt_url')
      if (error) { toast.error(L('删除失败')); return }
      void removeReceipts(supabase, data)
      toast.success(L('已删除 {n} 笔', { n: count }))
      toggleActive()
      router.refresh()
    } finally {
      setBusy(false)
    }
  }

  if (!active) {
    if (!hasTxns) return null
    return (
      <div className="px-4 pt-1 pb-2 flex justify-end">
        <button
          onClick={toggleActive}
          className="text-xs text-muted-foreground bg-muted px-3 py-1.5 rounded-lg hover:bg-muted/70 transition-colors"
        >
          <Icon e="☑️" />{' '}{L('批量编辑')}
        </button>
      </div>
    )
  }

  return (
    <>
      {/* Bottom action bar (sits above the BottomNav) */}
      <div className="fixed left-0 right-0 bottom-16 z-40 px-4">
        <div className="max-w-lg mx-auto bg-card border border-border rounded-2xl shadow-lg px-3 py-2.5 flex items-center gap-2">
          <span className="text-sm font-medium shrink-0">{L('已选 {n}', { n: count })}</span>
          <div className="flex-1" />
          <button
            disabled={busy || count === 0}
            onClick={() => setPicking(true)}
            className="text-xs bg-emerald-700 text-white px-3 py-1.5 rounded-lg disabled:opacity-40"
          >
            <Icon e="🏷️" />{' '}{L('修改')}
          </button>
          <button
            disabled={busy || count === 0}
            onClick={del}
            className="text-xs bg-red-600 text-white px-3 py-1.5 rounded-lg disabled:opacity-40"
          >
            <Icon e="🗑️" />{' '}{L('删除')}
          </button>
          <button
            onClick={toggleActive}
            className="text-xs text-muted-foreground px-2 py-1.5"
          >
            {L('取消')}
          </button>
        </div>
      </div>

      {/* Category picker sheet */}
      {picking && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-end" onClick={() => setPicking(false)}>
          <div className="w-full bg-card rounded-t-2xl p-4 max-h-[70dvh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            <p className="text-sm font-semibold mb-3">{L('这些是谁的？')}</p>
            <div className="mb-5 grid grid-cols-2 gap-2">
              {([['personal', L('个人'), '👤'], ['business', L('生意'), '🏪']] as const).map(([value, label, icon]) => (
                <button key={value} disabled={busy} onClick={() => applyLedger(value, label)} className="h-12 rounded-xl border border-border text-sm font-medium disabled:opacity-50"><Icon e={icon} /> {label}</button>
              ))}
            </div>
            <p className="text-sm font-semibold mb-3">{L('把选中的支出改为…')}</p>
            <div className="grid grid-cols-4 gap-1.5">
              {options.map(opt => (
                <button
                  key={opt.value}
                  disabled={busy}
                  onClick={() => applyCategory(opt.value)}
                  className="flex flex-col items-center gap-0.5 p-2 rounded-lg text-[11px] bg-muted/40 hover:bg-muted transition-colors disabled:opacity-50"
                >
                  <IconTile e={opt.icon} className="size-9 text-base" />
                  <span className="leading-tight text-center line-clamp-2">{ic(opt.label)}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  )
}
