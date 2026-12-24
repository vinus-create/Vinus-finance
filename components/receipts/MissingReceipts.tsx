'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import ReceiptField from './ReceiptField'

interface Row { id: string; name: string; amount: number; date: string }

/** Claimed for tax, but nothing to show if LHDN asks. */
export default function MissingReceipts({ rows }: { rows: Row[] }) {
  const router = useRouter()
  const [all, setAll] = useState(false)
  if (rows.length === 0) return null
  return (
    <section className="rounded-2xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-900 dark:bg-amber-950/20">
      <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">{rows.length} 笔报税的支出还没有单据</p>
      <div className="mt-3 space-y-2">
        {rows.slice(0, all ? undefined : 3).map(r => (
          <div key={r.id} className="space-y-2 rounded-xl bg-card p-3">
            <div className="flex items-baseline justify-between gap-3">
              <p className="truncate text-sm font-medium">{r.name}</p>
              <p className="shrink-0 text-xs tabular-nums text-muted-foreground">{r.date.slice(5).replace('-', '/')} · RM {r.amount.toFixed(2)}</p>
            </div>
            <ReceiptField txnId={r.id} onSaved={() => router.refresh()} />
          </div>
        ))}
      </div>
      {!all && rows.length > 3 && <button onClick={() => setAll(true)} className="mt-2 h-10 w-full text-xs font-medium text-amber-900 dark:text-amber-200">看全部 {rows.length} 笔</button>}
    </section>
  )
}
