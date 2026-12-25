// How much money can be spent today, and whose it is. Shared by the home page and the 90-day page. Pure.

const CASH_TYPES = new Set(['bank', 'ewallet', 'cash'])

export interface CashAccount { name: string; account_type: string; balance: number; include_in_net_worth: boolean; last_statement_date: string | null; updated_at: string | null }

/** An account belongs to the business when most of its rows do. `staleBefore`: older than this and the answer may be off. */
export function cashOnHand<A extends CashAccount>(accounts: A[], rows: Array<{ account_name: string; transaction_date: string; ledger: string | null }>, staleBefore: string) {
  const seen = new Map<string, { last: string; business: number; rows: number }>()
  for (const x of rows) {
    const e = seen.get(x.account_name) ?? { last: x.transaction_date, business: 0, rows: 0 }
    e.rows++
    if (x.ledger === 'business') e.business++
    if (x.transaction_date > e.last) e.last = x.transaction_date
    seen.set(x.account_name, e)
  }
  const isBusiness = (a: A) => { const e = seen.get(a.name); return !!e && e.business * 2 > e.rows }
  const asOf = (a: A): string | null => [a.last_statement_date, seen.get(a.name)?.last].filter(Boolean).sort().pop() ?? a.updated_at?.slice(0, 10) ?? null
  const cash = accounts.filter(a => a.include_in_net_worth && CASH_TYPES.has(a.account_type))
  const cards = accounts.filter(a => a.account_type === 'credit_card')
  const sum = (list: A[]) => list.reduce((s, a) => s + a.balance, 0)
  const fed = [...cash, ...cards].filter(a => a.account_type !== 'cash')   // accounts that come with statements
  return {
    personal: sum(cash.filter(a => !isBusiness(a))),
    business: sum(cash.filter(isBusiness)),
    cards,
    stale: fed.filter(a => (asOf(a) ?? '') < staleBefore),
    oldest: fed.map(asOf).sort((a, b) => (a ?? '').localeCompare(b ?? ''))[0] ?? null,
  }
}
