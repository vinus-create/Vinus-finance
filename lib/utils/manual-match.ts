import type { ParsedTransaction } from '@/lib/ai/parser'

// The same purchase twice: typed in (or sent to the Telegram bot) when it happened, and
// printed on the bank statement weeks later. The typed row becomes the bank's row and keeps
// its category, receipt and note; the statement row is not inserted.

export interface ManualRow {
  id: string; type: string; amount: number; account_name: string; to_account_name: string | null
  transaction_date: string; description: string | null; merchant_name: string | null
  import_batch_id: string | null; dedup_hash?: string | null
}
export interface ManualMerge {
  id: string
  patch: { account_name: string; transaction_date: string; description: string | null; merchant_name: string | null; reference_number: string | null }
}

const MAX_DAYS = 3   // card purchases reach the statement a few days late
// words every bank prints, which prove nothing
const NOISE = new Set('the and sdn bhd enterprise trading transfer payment pay fund duitnow qrpay sale debit credit card visa mastercard online banking bank maybank cimb rhb hsbc uob ocbc public mys myr kuala lumpur penang malaysia pulau pinang fpx ibg ref via from'.split(' '))
const words = (r: { description?: string | null; merchant_name?: string | null }) =>
  new Set((`${r.merchant_name ?? ''} ${r.description ?? ''}`.toLowerCase().match(/[a-z]{3,}|[一-鿿]{2,}/g) ?? []).filter(w => !NOISE.has(w)))

/** +1 money in, −1 money out, 0 does not touch this account */
function direction(r: { type: string; account_name: string; to_account_name?: string | null }, account: string): number {
  if (r.type === 'transfer') return r.to_account_name === account ? 1 : r.account_name === account ? -1 : 0
  return r.account_name !== account ? 0 : r.type === 'income' ? 1 : -1
}

export function matchManualEntries<T extends ParsedTransaction>(
  incoming: T[], existing: ManualRow[],
  opts: { account: string; accountIsCash: boolean; lastStatementDate: string | null; incomingHashes?: Set<string> },
): { rows: T[]; merges: ManualMerge[] } {
  const free = new Map(existing
    // rows from another import are not typed ones; a row this statement already names exactly belongs to that line
    .filter(m => !m.import_batch_id && !(m.dedup_hash && opts.incomingHashes?.has(m.dedup_hash)))
    .map(m => [m.id, m]))
  const merges: ManualMerge[] = []

  const rows = incoming.filter(t => {
    const mine = words(t)
    let best: { m: ManualRow; days: number } | null = null
    for (const m of free.values()) {
      if (Number(m.amount).toFixed(2) !== t.amount.toFixed(2)) continue
      const days = Math.abs(Date.parse(m.transaction_date) - Date.parse(t.transaction_date)) / 86_400_000
      if (days > MAX_DAYS || (best && best.days <= days)) continue
      const typedAsCash = !opts.accountIsCash && m.account_name.toLowerCase() === 'cash' && m.type === 'expense' && t.type === 'expense'
      // on the same account, only rows newer than the last statement can still be waiting for their bank line
      const sameAccount = direction(m, opts.account) !== 0 && direction(m, opts.account) === direction({ ...t, account_name: t.type === 'transfer' ? t.account_name : opts.account }, opts.account)
        && m.transaction_date > (opts.lastStatementDate ?? '')
      if (!typedAsCash && !sameAccount) continue
      // Proof beyond the amount: a word in common, or an amount no one can pay in cash (sen are rounded to 5)
      const odd = typedAsCash && Math.round(t.amount * 100) % 5 !== 0
      if (!odd && ![...words(m)].some(w => mine.has(w))) continue
      best = { m, days }
    }
    if (!best) return true
    const { m } = best
    free.delete(m.id)
    merges.push({ id: m.id, patch: {
      account_name: m.type === 'transfer' ? m.account_name : opts.account,
      transaction_date: t.transaction_date,
      description: t.description || m.description,   // the bank's words, so importing the statement again finds it
      merchant_name: m.merchant_name || m.description || t.merchant_name,
      reference_number: t.reference_number ?? null,
    } })
    return false
  })
  return { rows, merges }
}
