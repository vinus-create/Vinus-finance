import type { SupabaseClient } from '@supabase/supabase-js'
import { must } from './must'
import { selectAll, selectIn } from './select-all'
import { findMovements, myNames, type Leg, type Me, type Movement } from './transfer-match'
import type { Account as AccountRow } from '@/lib/types/app.types'

type Account = AccountRow & { last_statement_date: string | null }

/** My accounts and the names that mean "me". */
export async function loadMe(supabase: SupabaseClient, userId: string): Promise<Me & { all: Account[] }> {
  const [accounts, profile, business] = await Promise.all([
    must(supabase.from('accounts').select('*').eq('user_id', userId).order('created_at')),
    must(supabase.from('profiles').select('full_name, display_name').eq('id', userId).maybeSingle()),
    must(supabase.from('business_profiles').select('business_name').eq('user_id', userId).maybeSingle()),
  ])
  const all = (accounts.data ?? []) as Account[]
  return { all, accounts: all.filter(a => a.is_active), names: myNames([profile.data?.full_name, profile.data?.display_name, business.data?.business_name], all) }
}

export interface BookRow extends Leg { id: string; ledger: string | null; import_batch_id: string | null; is_duplicate_override: boolean; dedup_hash: string | null }
export const BOOK_COLUMNS = 'id, type, amount, currency, account_name, to_account_name, transaction_date, description, merchant_name, reference_number, expense_category, income_category, ledger, import_batch_id, is_duplicate_override, dedup_hash'

/** Which statement printed each row? Typed rows and receipts: none yet. */
export async function withPrinter<T extends Omit<BookRow, 'printedOn'>>(supabase: SupabaseClient, rows: T[], accounts: Array<{ id: string; name: string }>): Promise<Array<T & { printedOn: string | null }>> {
  const ids = rows.flatMap(r => r.import_batch_id ?? [])
  const batches = ids.length === 0 ? [] : await selectIn<{ id: string; account_id: string | null; source_type: string }>(ids, part => supabase.from('import_batches').select('id, account_id, source_type').in('id', part))
  const byId = new Map(batches.map(b => [b.id, b])), names = new Map(accounts.map(a => [a.id, a.name]))
  return rows.map(r => {
    const b = byId.get(r.import_batch_id ?? '')
    return { ...r, printedOn: b?.source_type !== 'pdf' ? null : names.get(b.account_id ?? '') ?? (r.type === 'transfer' ? null : r.account_name) }
  })
}

/** The rows of the book a week around these days. */
export async function bookAround(supabase: SupabaseClient, userId: string, days: string[], accounts: Array<{ id: string; name: string }>): Promise<BookRow[]> {
  const sorted = days.filter(Boolean).sort()
  if (!sorted.length) return []
  const shift = (d: string, n: number) => new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10)
  const rows = await selectAll<Omit<BookRow, 'printedOn'>>((from, to) => supabase.from('transactions').select(BOOK_COLUMNS).eq('user_id', userId)
    .gte('transaction_date', shift(sorted[0], -7)).lte('transaction_date', shift(sorted[sorted.length - 1], 7)).order('id').range(from, to))
  return withPrinter(supabase, rows, accounts)
}

/** New lines that are the other half of something in the book (or of each other). Only what is certain; old rows are never paired with old rows. */
export function joinNew<N extends Omit<Leg, 'printedOn'>>(incoming: N[], book: BookRow[], statement: string | null, me: Me): Array<Omit<Movement<never>, 'rows' | 'sure'> & { fresh: N[]; old: BookRow | null }> {
  const legs: Array<Leg & { is: { fresh: N } | { old: BookRow } }> = [...incoming.map(t => ({ ...t, printedOn: statement, is: { fresh: t } })), ...book.map(r => ({ ...r, is: { old: r } }))]
  return findMovements(legs, me, r => 'old' in r.is).flatMap(m => {
    const fresh = m.rows.flatMap(r => 'fresh' in r.is ? [r.is.fresh] : []), old = m.rows.flatMap(r => 'old' in r.is ? [r.is.old] : [])[0] ?? null
    return m.sure && fresh.length > 0 ? [{ from: m.from, to: m.to, fresh, old }] : []
  })
}
