'use client'

import { useSyncExternalStore } from 'react'
import { EXPENSE_CATEGORY_MAP } from '@/lib/constants/categories'
import type { ExpenseCategory } from '@/lib/types/app.types'
import { IconTile } from '@/components/ui/icon'
import type { Recurring } from '@/lib/utils/recurring'
import { useLang } from '@/lib/i18n/LanguageProvider'

// ponytail: "not a bill" is remembered on this device only; a table when someone uses two phones
const KEY = 'recurring_no', CHANGED = 'recurring-no-changed'
const subscribe = (cb: () => void) => { window.addEventListener(CHANGED, cb); return () => window.removeEventListener(CHANGED, cb) }
const read = () => { try { return localStorage.getItem(KEY) ?? '[]' } catch { return '[]' } }

export default function RecurringCard({ items, onAdd }: { items: Recurring[]; onAdd: (r: Recurring) => void }) {
  const { L } = useLang()
  const hidden: string[] = JSON.parse(useSyncExternalStore(subscribe, read, () => '[]'))
  const show = items.filter(r => !hidden.includes(r.key))
  if (show.length === 0) return null

  function dismiss(key: string) {
    try { localStorage.setItem(KEY, JSON.stringify([...hidden, key])) } catch { /* private mode: it just comes back */ }
    window.dispatchEvent(new Event(CHANGED))
  }

  return (
    <section className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 dark:border-emerald-900 dark:bg-emerald-950/20">
      <p className="text-sm font-semibold">{L('这些好像每个月都付')}</p>
      <p className="mb-3 text-xs text-muted-foreground">{L('加进账单，就会提早提醒你')}</p>
      <div className="space-y-2">
        {show.map(r => (
          <div key={r.key} className="rounded-xl bg-card p-3">
            <div className="flex items-center gap-3">
              <IconTile e={EXPENSE_CATEGORY_MAP[r.category as ExpenseCategory]?.icon ?? '🧾'} className="size-9 text-base" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{r.name}</p>
                <p className="text-xs text-muted-foreground">{L('每月 {day} 号左右 · 付了 {months} 个月', { day: r.day, months: r.months })}</p>
              </div>
              <p className="shrink-0 text-sm font-semibold tabular-nums">RM {r.amount.toFixed(2)}</p>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button onClick={() => dismiss(r.key)} className="h-10 rounded-lg bg-muted text-xs font-medium">{L('不是')}</button>
              <button onClick={() => onAdd(r)} className="h-10 rounded-lg bg-emerald-700 text-xs font-semibold text-white">{L('加进账单')}</button>
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}
