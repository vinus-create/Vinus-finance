import { accountBooks, type IsBusiness } from './books'

// How much money can be spent today, and whose it is. Shared by the home page and the 90-day page. Pure.

const CASH_TYPES = new Set(['bank', 'ewallet', 'cash'])

export interface CashAccount { name: string; account_type: string; balance: number; include_in_net_worth: boolean; last_statement_date: string | null; updated_at: string | null }

/** `staleBefore`: an account whose newest row is older than this may be off. */
export function cashOnHand<A extends CashAccount>(accounts: A[], rows: Array<{ account_name: string; transaction_date: string; ledger: string | null }>, staleBefore: string, whose: IsBusiness = accountBooks(accounts, rows).isBusiness) {
  const last = new Map<string, string>()
  for (const x of rows) if (x.transaction_date > (last.get(x.account_name) ?? '')) last.set(x.account_name, x.transaction_date)
  const isBusiness = (a: A) => whose(a.name)
  const asOf = (a: A): string | null => [a.last_statement_date, last.get(a.name)].filter(Boolean).sort().pop() ?? a.updated_at?.slice(0, 10) ?? null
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
