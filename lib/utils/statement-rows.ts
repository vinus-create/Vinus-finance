import type { ParsedTransaction } from '@/lib/ai/parser'
import type { SaveTransactionRow } from '@/lib/types/ingest.types'

/**
 * Put a parsed statement's rows on `account`. `parsedAs` is the name the server
 * used for the statement's own account: a transfer INTO it (card payment
 * received) keeps its source ("" = unknown) and lands on `account` instead.
 */
export function onAccount(rows: ParsedTransaction[], parsedAs: string | null, account: string | null): SaveTransactionRow[] {
  return rows.map(t => {
    const incoming = t.type === 'transfer' && !!parsedAs && t.to_account_name === parsedAs
    return incoming
      ? { ...t, account_name: t.account_name ?? '', to_account_name: account }
      : { ...t, account_name: account ?? t.account_name, to_account_name: t.to_account_name ?? null }
  })
}

type Kind = 'income' | 'expense' | 'transfer'
interface Kinded { type: Kind; account_name: string; to_account_name?: string | null; expense_category?: string | null; income_category?: string | null }
/** Change what a row is. Money in stays in: income that becomes a transfer arrives on its account, it does not leave it. */
export function asType<T extends Kinded>(r: T, type: Kind): T {
  const ends = r.type === type ? {}
    : type === 'transfer' ? (r.type === 'income' ? { account_name: '', to_account_name: r.account_name || null } : { to_account_name: null })
    : r.type === 'transfer' ? { account_name: (type === 'income' ? r.to_account_name || r.account_name : r.account_name || r.to_account_name) ?? '', to_account_name: null }
    : {}
  return { ...r, type, ...ends, expense_category: type === 'expense' ? r.expense_category ?? 'other_expense' : null, income_category: type === 'income' ? r.income_category ?? 'other_income' : null }
}
