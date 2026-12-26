import { flow, type FlowRow } from './money'

// One person, two books: the shop's money and my own. Every page that shows one or the other asks here. Pure.
// What I take out of the shop is not a cost of the shop and not income of the household twice over: it is one transfer that
// leaves one book and arrives in the other (an "owner's draw"). In both books together it cancels out.

export type Ledger = 'personal' | 'business'
export type Book = Ledger | 'all'
export interface BookRow extends FlowRow { ledger?: string | null; account_name: string; to_account_name?: string | null }
export type IsBusiness = (account: string | null | undefined) => boolean

/** What I said about an account. The column comes with migration 006; until then, and until I say something new, it stands in the notes. */
export const whose = (a: { ledger?: string | null; notes?: string | null }) => (/^ledger:(personal|business|both)$/m.exec(a.notes ?? '')?.[1] ?? a.ledger ?? null) as Ledger | 'both' | null

/**
 * Whose accounts are these? What I said about an account counts; one I said nothing about (an import just created it, or
 * migration 006 has not run) is what most of its rows say. "both" is my own card or account that sometimes pays for the
 * shop: the money on it is mine.
 */
export function accountBooks(accounts: Array<{ name: string; ledger?: string | null; notes?: string | null }>, rows: Array<Omit<BookRow, 'amount' | 'type'> & { type?: string }>) {
  const seen = new Map<string, { business: number; rows: number }>()
  for (const r of rows) {
    if (r.type === 'transfer') continue                      // whichever statement came first labelled it
    const e = seen.get(r.account_name) ?? { business: 0, rows: 0 }
    e.rows++
    if (r.ledger === 'business') e.business++
    seen.set(r.account_name, e)
  }
  const said = new Map(accounts.map(a => [a.name, whose(a)]))
  const share = (name: string) => { const e = seen.get(name); return e ? e.business / e.rows : 0 }
  const isBusiness: IsBusiness = name => !!name && (said.get(name) ? said.get(name) === 'business' : share(name) > 0.5)
  return {
    isBusiness,
    isMixed: (name: string) => said.get(name) ? said.get(name) === 'both' : share(name) > 0.1 && share(name) <= 0.5,
    hasBusiness: accounts.some(a => ['business', 'both'].includes(whose(a) ?? '')) || rows.some(r => r.ledger === 'business'),
  }
}

/** Money that changes books. toMe: out of the shop. back: put into the shop. null: everything else, also a transfer inside one book. */
export function crossing(r: BookRow, isBusiness: IsBusiness): 'toMe' | 'back' | null {
  if (r.type !== 'transfer') return null
  const from = isBusiness(r.account_name), to = isBusiness(r.to_account_name)
  return from === to ? null : from ? 'toMe' : 'back'
}

/** A bill belongs to the shop when it pays for something only a shop has, or is taken from the shop's account. */
const SHOP_ONLY = new Set(['stock_purchase', 'advertising', 'platform_fee', 'shipping', 'staff_salary', 'professional_fee'])
export const billBook = (b: { expense_category?: string | null; auto_deduct_account?: string | null }, isBusiness: IsBusiness): Ledger =>
  SHOP_ONLY.has(b.expense_category ?? '') || isBusiness(b.auto_deduct_account) ? 'business' : 'personal'

/** The rows of one book. A transfer belongs where its accounts are; one that crosses over is in both, as money in or out. */
export function ofBook<T extends BookRow>(book: Book, rows: T[], isBusiness: IsBusiness): Array<T & { way?: 'in' | 'out' }> {
  if (book === 'all') return rows
  return rows.flatMap((r): Array<T & { way?: 'in' | 'out' }> => {
    if (r.type !== 'transfer') return (r.ledger === 'business') === (book === 'business') ? [r] : []
    const c = crossing(r, isBusiness)
    if (c) return [{ ...r, way: (c === 'toMe') === (book === 'personal') ? 'in' : 'out' }]
    return isBusiness(r.account_name || r.to_account_name) === (book === 'business') ? [r] : []
  })
}

/** For averages: what crosses over counts as money in or out of this book. */
export const asFlow = <T extends BookRow & { way?: 'in' | 'out' }>(r: T): T => r.way ? { ...r, type: r.way === 'in' ? 'income' : 'expense', income_category: null, expense_category: null } : r

const cents = (n: number) => Math.round(n * 100) / 100

/** Where the money went. business.left + personal.left = everything in − everything out. toMe is net of what I put back. */
export function whereItWent(rows: BookRow[], isBusiness: IsBusiness) {
  const one = (l: Ledger) => { const f = flow(rows.filter(r => (r.ledger === 'business') === (l === 'business'))); return { in: f.income, out: f.expense } }
  const business = one('business'), personal = one('personal')
  let toMe = 0
  for (const r of rows) {
    const c = (r.currency ?? 'MYR') === 'MYR' ? crossing(r, isBusiness) : null
    if (c) toMe += c === 'toMe' ? Number(r.amount) : -Number(r.amount)
  }
  toMe = cents(toMe)
  return { toMe, business: { ...business, left: cents(business.in - business.out - toMe) }, personal: { ...personal, left: cents(personal.in + toMe - personal.out) } }
}
export type WhereItWent = ReturnType<typeof whereItWent>

/** Accounts whose statements stop before the end of this month ("2026-09"): what the month shows of them is not everything. */
export const notPrintedYet = (accounts: Array<{ name: string; is_active?: boolean; last_statement_date?: string | null }>, month: string, today: string) =>
  month >= today.slice(0, 7) ? []      // this month's statements do not exist yet
    : accounts.filter(a => a.is_active !== false && a.last_statement_date && a.last_statement_date < `${month}-28`).map(a => a.name)

/** What a row does to its book: + in, − out, 0 stays inside. For totals per day. */
export const signed = (r: BookRow & { way?: 'in' | 'out' }) => (r.currency ?? 'MYR') !== 'MYR' ? 0
  : r.type === 'income' || r.way === 'in' ? Number(r.amount) : r.type === 'expense' || r.way === 'out' ? -Number(r.amount) : 0

/** "Maybank Islamic (MY SHOP)" → "Maybank Islamic", unless the two ends would then read the same. */
export function shortNames(from: string | null | undefined, to: string | null | undefined): [string, string] {
  const cut = (n: string | null | undefined) => (n ?? '').replace(/\s*[(（][^)）]*[)）]/g, '').trim() || (n ?? '')
  return cut(from) === cut(to) ? [from ?? '', to ?? ''] : [cut(from), cut(to)]
}
