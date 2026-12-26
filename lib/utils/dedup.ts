import { createHash } from 'crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { selectAll } from './select-all'

// ─────────────────────────────────────────────────────────────
// Transaction fingerprint — TypeScript twin of the SQL function
// public.fn_txn_dedup_hash (supabase/migrations/001_automation_foundation.sql).
//
// ⚠️ INVARIANT: this recipe MUST stay byte-identical to the SQL version.
// Recipe: md5( user_id | lower(account) | YYYY-MM-DD | type | amount(2dp) |
//              trimmed-ref OR whitespace-collapsed lowercase description )
//
// Fixture vector (same in SQL):
//   computeDedupHash('00000000-0000-0000-0000-000000000001', 'Maybank',
//     '2026-03-16', 'expense', 29, null, '  Chicken  Rice ')
//   === md5('00000000-0000-0000-0000-000000000001|maybank|2026-03-16|expense|29.00| chicken rice ')
// ─────────────────────────────────────────────────────────────

export function computeDedupHash(
  userId: string,
  accountName: string | null,
  transactionDate: string,   // YYYY-MM-DD
  type: string,              // income | expense | transfer
  amount: number,
  referenceNumber: string | null,
  description: string | null,
): string {
  const ref = (referenceNumber ?? '').trim()
  // SQL: lower(regexp_replace(coalesce(desc,''), '\s+', ' ', 'g')) — note: NO trim
  const descNorm = (description ?? '').replace(/\s+/g, ' ').toLowerCase()
  const tail = ref !== '' ? ref : descNorm
  const payload = [
    userId,
    (accountName ?? '').toLowerCase(),
    transactionDate,
    type,
    amount.toFixed(2),
    tail,
  ].join('|')
  return createHash('md5').update(payload, 'utf8').digest('hex')
}

/**
 * The same parts always give the same row id, so writing something twice (a retry, a double tap,
 * a message Telegram delivers again) hits the primary key instead of making a second row.
 */
export function stableId(...parts: Array<string | number>): string {
  const h = createHash('md5').update(parts.join('|'), 'utf8').digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

export function sha256Hex(buf: Buffer | Uint8Array): string {
  return createHash('sha256').update(buf).digest('hex')
}

export interface BookLine {
  type: string; amount: number | string; account_name: string; to_account_name?: string | null
  transaction_date: string; description?: string | null; reference_number?: string | null
}
/**
 * One printed line of `account`, whatever became of it since: a card payment that was imported as income and later turned
 * into a transfer is still the same line. null: the row has nothing to do with that account.
 */
export function lineKey(r: BookLine, account: string): string | null {
  const is = (n?: string | null) => (n ?? '').toLowerCase() === account.toLowerCase()
  const way = r.type === 'transfer' ? (is(r.to_account_name) ? 'in' : is(r.account_name) ? 'out' : null) : !is(r.account_name) ? null : r.type === 'income' ? 'in' : 'out'
  const words = (r.reference_number ?? '').trim() || (r.description ?? '').replace(/\s+/g, ' ').trim().toLowerCase()
  return way && [account.toLowerCase(), way, r.transaction_date, Number(r.amount).toFixed(2), words].join('|')
}

/**
 * Splits rows into those the book does not have yet and those it has. Of k identical lines on the paper, when the book holds
 * m of them, only k − m are new: two identical coffees on one day both come in, and neither comes in twice.
 */
export async function splitKnown<T extends BookLine>(supabase: SupabaseClient, userId: string, rows: T[], statement: string | null): Promise<{ fresh: T[]; known: T[] }> {
  const accountOf = (r: T) => statement ?? (r.account_name || r.to_account_name || '')
  const days = rows.map(r => r.transaction_date).filter(Boolean).sort()
  const inBook = new Map<string, number>()
  for (const account of new Set(rows.map(accountOf))) {
    if (!account || !days.length) continue
    const touching = (column: 'account_name' | 'to_account_name') => selectAll<BookLine & { id: string }>((from, to) => supabase.from('transactions')
      .select('id, type, amount, account_name, to_account_name, transaction_date, description, reference_number')
      .eq('user_id', userId).eq(column, account).gte('transaction_date', days[0]).lte('transaction_date', days[days.length - 1])
      .order('id').range(from, to))
    const found = new Map((await Promise.all([touching('account_name'), touching('to_account_name')])).flat().map(r => [r.id, r]))
    for (const r of found.values()) { const k = lineKey(r, account); if (k) inBook.set(k, (inBook.get(k) ?? 0) + 1) }
  }
  const fresh: T[] = [], known: T[] = []
  for (const r of rows) {
    const k = lineKey(r, accountOf(r)) ?? '', left = inBook.get(k) ?? 0
    if (left > 0) { inBook.set(k, left - 1); known.push(r) } else fresh.push(r)
  }
  return { fresh, known }
}
