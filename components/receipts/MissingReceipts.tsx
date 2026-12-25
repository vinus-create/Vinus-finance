'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import ReceiptField from './ReceiptField'
import { useLang } from '@/lib/i18n/LanguageProvider'

interface Row { id: string; name: string; amount: number; date: string }

/** Claimed for tax, but nothing to show if LHDN asks. */
export default function MissingReceipts({ rows }: { rows: Row[] }) {
  const { L } = useLang()
  const router = useRouter()
  const [all, setAll] = useState(false)
  if (rows.length === 0) return null
  return (
    <section className="rounded-2xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-900 dark:bg-amber-950/20">
      <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">{L('{n} 笔报税的支出还没有单据', { n: rows.length })}</p>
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
      {!all && rows.length > 3 && <button onClick={() => setAll(true)} className="mt-2 h-10 w-full text-xs font-medium text-amber-900 dark:text-amber-200">{L('看全部 {n} 笔', { n: rows.length })}</button>}
    </section>
  )
}
