import { EXPENSE_TO_RELIEF } from '@/lib/constants/tax-relief-map'
import type { ExpenseCategory } from '@/lib/types/app.types'

// What the year's own transactions say about tax reliefs. Worked out fresh every time and never stored:
// the running total kept until v1.114 grew again whenever a statement was deleted and imported once more.

export interface ReliefTxn {
  type: string
  expense_category: string | null
  amount: number | string
  currency: string | null
  ledger: string | null
  is_tax_deductible: boolean
}
export interface ReliefSum { amount: number; count: number }

/**
 * auto: surely this relief. maybe: the category can be a relief (a pharmacy receipt, an insurance premium), a person has to look.
 * A business expense is a deduction of the business, not a personal relief.
 */
export function reliefsFromTxns(rows: ReliefTxn[]): Record<'auto' | 'maybe', Record<string, ReliefSum>> {
  const out: Record<'auto' | 'maybe', Record<string, ReliefSum>> = { auto: {}, maybe: {} }
  for (const r of rows) {
    if (r.type !== 'expense' || !r.is_tax_deductible || r.ledger === 'business' || (r.currency ?? 'MYR') !== 'MYR') continue
    const map = EXPENSE_TO_RELIEF[r.expense_category as ExpenseCategory]
    if (!map) continue
    const sum = (out[map.mode === 'auto' ? 'auto' : 'maybe'][map.relief] ??= { amount: 0, count: 0 })
    sum.amount = Math.round((sum.amount + Number(r.amount)) * 100) / 100
    sum.count++
  }
  return out
}

export interface ReliefRow { category: string; claimed_amount: number; manual: number; auto: ReliefSum | null }

/**
 * Typed by hand + worked out from transactions. A saved row that still carries linked ids is an old
 * running total (before v1.115), so the transactions are asked instead of it.
 */
export function mergeReliefs(saved: Array<{ category: string; claimed_amount: number | string; linked_transaction_ids: string[] | null }>, auto: Record<string, ReliefSum>): ReliefRow[] {
  const manual = new Map(saved.filter(r => !r.linked_transaction_ids?.length).map(r => [r.category, Number(r.claimed_amount)]))
  return [...new Set([...manual.keys(), ...Object.keys(auto)])].map(category => {
    const m = manual.get(category) ?? 0, a = auto[category] ?? null
    return { category, manual: m, auto: a, claimed_amount: Math.round((m + (a?.amount ?? 0)) * 100) / 100 }
  })
}
