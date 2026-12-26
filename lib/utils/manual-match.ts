import type { ParsedTransaction } from '@/lib/ai/parser'
import type { Leg } from '@/lib/utils/transfer-match'

// The same purchase twice: typed in, sent to the Telegram bot or read from a receipt when it happened,
// and printed on the bank statement weeks later. The typed row becomes the bank's row and keeps
// its category, receipt and note; the statement row is not inserted.

export interface ManualRow {
  id: string; type: string; amount: number | string; currency?: string | null; account_name: string; to_account_name?: string | null
  transaction_date: string; description?: string | null; merchant_name?: string | null
  /** the account whose statement printed it; null: no bank has shown it yet */
  printedOn: string | null; dedup_hash?: string | null
}
export interface ManualMerge {
  id: string
  patch: { account_name: string; transaction_date: string; description: string | null; merchant_name: string | null; reference_number: string | null }
}

const MAX_DAYS = 3   // card purchases reach the statement a few days late
// words every bank prints, which prove nothing
const NOISE = new Set('the and sdn bhd enterprise trading transfer payment pay fund duitnow qrpay sale debit credit card visa mastercard online banking bank maybank cimb rhb hsbc uob ocbc public mys myr kuala lumpur penang malaysia pulau pinang fpx ibg ref via from kedai restoran restaurant'.split(' '))
export const words = (r: { description?: string | null; merchant_name?: string | null }) =>
  new Set((`${r.merchant_name ?? ''} ${r.description ?? ''}`.toLowerCase().match(/[a-z]{3,}|[一-鿿]{2,}/g) ?? []).filter(w => !NOISE.has(w)))

const apart = (a: { transaction_date: string }, b: { transaction_date: string }) => Math.abs(Date.parse(a.transaction_date) - Date.parse(b.transaction_date)) / 86_400_000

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
    // what another statement printed is not typed; a row this statement already names exactly belongs to that line
    .filter(m => !m.printedOn && !(m.dedup_hash && opts.incomingHashes?.has(m.dedup_hash)))
    .map(m => [m.id, m]))
  const merges: ManualMerge[] = []
  const first = incoming.map(t => t.transaction_date).sort()[0] ?? ''

  // What a word proves goes first. Then the statement's own account needs no word: the bank prints every payment, whatever it
  // calls it ("DR-ECP" for TNB, the stall owner's name for breakfast). Same day before the day after.
  let rows = incoming
  for (const { most, named } of [{ most: MAX_DAYS, named: true }, { most: 0, named: false }, { most: 1, named: false }]) rows = rows.filter(t => {
    const mine = words(t)
    let best: { m: ManualRow; days: number } | null = null
    for (const m of free.values()) {
      if (Number(m.amount).toFixed(2) !== t.amount.toFixed(2) || (m.currency ?? 'MYR') !== (t.currency || 'MYR')) continue
      const days = apart(m, t)
      if (days > most || (best && best.days <= days)) continue
      const typedAsCash = !opts.accountIsCash && m.account_name.toLowerCase() === 'cash' && m.type === 'expense' && t.type === 'expense'
      // on the same account, a row waits for its bank line when no statement has reached its day yet: it is newer than the last one, or inside this one
      const sameAccount = direction(m, opts.account) !== 0 && direction(m, opts.account) === direction({ ...t, account_name: t.type === 'transfer' ? t.account_name : opts.account }, opts.account)
        && (m.transaction_date > (opts.lastStatementDate ?? '') || m.transaction_date >= first)
      if (!named) { if (!sameAccount || m.type !== t.type || m.type === 'transfer') continue; best = { m, days }; continue }      // a transfer has two ends: transfer-match.ts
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
      description: t.description || m.description || null,   // the bank's words, so importing the statement again finds it
      merchant_name: m.merchant_name || m.description || t.merchant_name || null,
      reference_number: t.reference_number ?? null,
    } })
    return false
  })
  return { rows, merges }
}

export interface Twice<T> { keep: T; drop: T[]; patch: { merchant_name: string | null; expense_category: string | null; income_category: string | null } }

/**
 * A payment that stands in the book typed and printed, where the import could not be sure: paid with a card but typed as cash
 * under another name, or typed when the statement was already there. Only a person can say.
 */
export function typedTwice<T extends Leg>(rows: T[]): Twice<T>[] {
  const key = (r: T) => `${r.type}${r.currency ?? 'MYR'}${Number(r.amount).toFixed(2)}`
  const printed = new Map<string, T[]>(), until = new Map<string, string>()      // until: how far the statements of an account reach
  for (const r of rows) if (r.printedOn) {
    if (r.transaction_date > (until.get(r.printedOn) ?? '')) until.set(r.printedOn, r.transaction_date)
    if (r.type !== 'transfer') printed.set(key(r), [...printed.get(key(r)) ?? [], r])
  }
  return rows.filter(r => !r.printedOn && r.type !== 'transfer').flatMap(typed => {
    const covered = typed.transaction_date <= (until.get(typed.account_name) ?? '')
    const [keep] = (printed.get(key(typed)) ?? [])
      .filter(p => p.account_name === typed.account_name ? covered && apart(p, typed) <= MAX_DAYS
        : Number(typed.amount) >= 15 && apart(p, typed) <= 1)      // a few ringgit twice in a day are two coffees
      .sort((a, b) => apart(a, typed) - apart(b, typed))
    if (!keep) return []
    printed.set(key(typed), printed.get(key(typed))!.filter(p => p !== keep))
    const said = (mine?: string | null, bank?: string | null) => mine && !mine.startsWith('other_') ? mine : bank ?? mine ?? null
    return [{ keep, drop: [typed], patch: { merchant_name: typed.merchant_name || typed.description || keep.merchant_name || null,
      expense_category: said(typed.expense_category, keep.expense_category), income_category: said(typed.income_category, keep.income_category) } }]
  })
}
