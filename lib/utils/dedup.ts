import { createHash } from 'crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { selectAll, selectIn } from './select-all'
import { words } from './manual-match'
import { must } from './must'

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
  transaction_date: string; description?: string | null; merchant_name?: string | null; reference_number?: string | null
}
/** A statement that is in the book: which days it covers completely, first to last. */
export interface Paper { from: string; to: string }
/**
 * Two files that print the same days: a yearly statement on top of the monthly ones, or one period downloaded twice. The words need
 * not be the same, because the AI does not write a line the same way twice. It is one payment when both name something in common,
 * or when the other statement covers that whole day: then it has printed everything of the day, this line too.
 */
export function printedBefore(line: BookLine, old: BookLine & { paper: Paper | null }): boolean {
  if (!old.paper) return false
  if (line.transaction_date >= old.paper.from && line.transaction_date <= old.paper.to) return true
  const numbers = (r: BookLine): string[] => `${r.reference_number ?? ''} ${r.description ?? ''}`.match(/\d{5,}/g) ?? []
  const said = new Set([...words(old), ...numbers(old)])
  return [...words(line), ...numbers(line)].some(w => said.has(w))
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
/** alike: printed by another file of this account, in other words. */
export async function splitKnown<T extends BookLine>(supabase: SupabaseClient, userId: string, rows: T[], statement: string | null): Promise<{ fresh: T[]; known: T[]; alike: T[] }> {
  const accountOf = (r: T) => statement ?? (r.account_name || r.to_account_name || '')
  const days = rows.map(r => r.transaction_date).filter(Boolean).sort()
  const inBook = new Map<string, BookIn[]>()
  for (const account of new Set(rows.map(accountOf))) {
    if (!account || !days.length) continue
    const touching = (column: 'account_name' | 'to_account_name') => selectAll<BookIn>((from, to) => supabase.from('transactions')
      .select('id, type, amount, account_name, to_account_name, transaction_date, description, merchant_name, reference_number, import_batch_id')
      .eq('user_id', userId).eq(column, account).gte('transaction_date', days[0]).lte('transaction_date', days[days.length - 1])
      .order('id').range(from, to))
    const found = new Map((await Promise.all([touching('account_name'), touching('to_account_name')])).flat().map(r => [r.id, r]))
    for (const r of found.values()) { const k = lineKey(r, account); if (k) inBook.set(k, [...inBook.get(k) ?? [], r]) }
  }
  let fresh: T[] = []
  const known: T[] = [], alike: T[] = []
  for (const r of rows) {
    if (inBook.get(lineKey(r, accountOf(r)) ?? '')?.pop()) known.push(r); else fresh.push(r)
  }
  const left = [...inBook.values()].flat().filter(r => r.import_batch_id)
  if (statement && fresh.length && left.length) {
    const papers = await papersOf(supabase, userId, left, statement), amountOf = (r: BookLine) => lineKey({ ...r, reference_number: null, description: null }, statement)
    const old = left.flatMap(r => papers.has(r.import_batch_id!) ? [{ ...r, paper: papers.get(r.import_batch_id!)! }] : [])
    fresh = fresh.filter(r => {
      const k = amountOf(r), hits = old.filter(o => amountOf(o) === k && printedBefore(r, o))
      const hit = hits.find(o => [...words(o)].some(w => words(r).has(w))) ?? hits[0]
      if (hit) { old.splice(old.indexOf(hit), 1); alike.push(r) }
      return !hit
    })
  }
  return { fresh, known, alike }
}
type BookIn = BookLine & { id: string; import_batch_id: string | null }

/** The statements of `account` these rows came from. */
async function papersOf(supabase: SupabaseClient, userId: string, rows: BookIn[], account: string): Promise<Map<string, Paper>> {
  const [batches, { data: mine }] = await Promise.all([
    selectIn<{ id: string; account_id: string | null; source_type: string; statement_period_start: string | null; statement_period_end: string | null; created_at: string }>(
      rows.map(r => r.import_batch_id!), part => supabase.from('import_batches').select('id, account_id, source_type, statement_period_start, statement_period_end, created_at').in('id', part)),
    must(supabase.from('accounts').select('id').eq('user_id', userId).eq('name', account)),
  ])
  return new Map(batches.flatMap(b => {
    if (b.source_type !== 'pdf' || (b.account_id && !mine?.some(a => a.id === b.account_id))) return []      // another bank printed that row
    const before = new Date(Date.parse(b.created_at) + (8 - 24) * 3_600_000).toISOString().slice(0, 10)      // the day it was downloaded, in Malaysia, may not have been over yet
    return [[b.id, { from: b.statement_period_start ?? '9', to: [b.statement_period_end ?? '', before].sort()[0] }] as const]
  }))
}
