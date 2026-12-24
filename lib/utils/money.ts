// The money definitions every page shares. Pure, no imports, so
// lib/utils/logic.test.mjs can run them directly in Node.

const cents = (n: number) => Math.round(n * 100) / 100

// ─── Net worth: one definition for home, accounts, the AI report and the daily snapshot ───
// = counted accounts + property/car/other assets − loans.
// Share holdings are NOT added: their value already sits in the investment
// account (broker) balance, and adding both would count it twice.
// A mortgage without its house would read as −RM 350,000, so until at least one
// asset is recorded the loans stay out of `total` and `complete` is false.
// snapshot_net_worth() in migration 003 follows the same rule — change both.
export interface NetWorth { total: number; have: number; owe: number; things: number; loans: number; complete: boolean }
export function netWorth(
  accounts: Array<{ balance: number | string; include_in_net_worth: boolean }>,
  assets: Array<{ estimated_value: number | string }>,
  loans: Array<{ outstanding_balance: number | string }>,
): NetWorth {
  let have = 0, owe = 0
  for (const a of accounts) if (a.include_in_net_worth) { const b = Number(a.balance); if (b >= 0) have += b; else owe -= b }
  const things = assets.reduce((s, a) => s + Number(a.estimated_value), 0)
  const debt = loans.reduce((s, l) => s + Number(l.outstanding_balance), 0)
  const complete = debt === 0 || things > 0
  return { total: cents(have - owe + (complete ? things - debt : 0)), have: cents(have), owe: cents(owe), things: cents(things), loans: cents(debt), complete }
}

// ─── Income and spending ───
// Money that comes back (refund, cashback, claim) lowers spending; it is not
// earned. Transfers and rows still in a foreign currency are left out.
const MONEY_BACK = new Set(['refund', 'cashback', 'reimbursement'])
export interface FlowRow { type: string; amount: number | string; income_category?: string | null; currency?: string | null }
export const isMoneyBack = (r: FlowRow) => r.type === 'income' && MONEY_BACK.has(r.income_category ?? '')
export function flow(rows: FlowRow[]): { income: number; expense: number } {
  let income = 0, expense = 0
  for (const r of rows) {
    if ((r.currency ?? 'MYR') !== 'MYR') continue
    if (r.type === 'expense') expense += Number(r.amount)
    else if (isMoneyBack(r)) expense -= Number(r.amount)
    else if (r.type === 'income') income += Number(r.amount)
  }
  return { income: cents(income), expense: cents(expense) }
}

// ─── Statement check: opening balance + every row = closing balance? ───
// `account` = the statement's own account. diff ≠ 0 means a row was missed or misread.
export function reconcile(
  rows: Array<FlowRow & { to_account_name?: string | null }>,
  account: string, opening: number | null, closing: number | null, isCard: boolean,
): { opening: number; closing: number; diff: number } | null {
  if (opening === null || closing === null || rows.some(r => (r.currency ?? 'MYR') !== 'MYR')) return null
  let moved = 0
  for (const r of rows) {
    const incoming = r.type === 'income' || (r.type === 'transfer' && r.to_account_name === account)
    moved += (incoming ? 1 : -1) * Number(r.amount)
  }
  // a card statement prints what is owed: spending raises it, payments lower it
  return { opening, closing, diff: cents(closing - (opening + (isCard ? -moved : moved))) }
}

// ─── Share holding from its trades (weighted average cost) ───
// Selling takes shares out at the average cost and leaves the average alone.
export function holdingFromTrades(
  trades: Array<{ trade_type: string; shares: number; price_per_share: number; fees?: number | null; trade_date?: string }>,
): { shares: number; avgCost: number } {
  let shares = 0, cost = 0
  for (const t of [...trades].sort((a, b) => (a.trade_date ?? '').localeCompare(b.trade_date ?? ''))) {
    const n = Number(t.shares)
    if (t.trade_type === 'buy') { shares += n; cost += n * Number(t.price_per_share) + Number(t.fees ?? 0) }
    else if (n >= shares) { shares = 0; cost = 0 }
    else { cost -= n * (cost / shares); shares -= n }
  }
  return { shares, avgCost: shares > 0 ? cost / shares : 0 }
}
