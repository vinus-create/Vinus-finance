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
