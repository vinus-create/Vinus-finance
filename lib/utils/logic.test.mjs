// node lib/utils/logic.test.mjs   (Node 24 runs the .ts files as they are)
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
// the app imports without .ts and with @/; teach Node the same two habits
registerHooks({ resolve(spec, ctx, next) {
  const url = spec.startsWith('@/') ? new URL(`../../${spec.slice(2)}`, import.meta.url) : spec.startsWith('.') ? new URL(spec, ctx.parentURL) : null
  return next(url ? (existsSync(fileURLToPath(url) + '.ts') ? url.href + '.ts' : url.href) : spec, ctx)
} })
import { advanceDate, upcomingDues, verdict } from './outlook.ts'
import { groupRows, tidyKey, tidyPatch, suggest, OWN_TRANSFER } from './tidy.ts'

assert.equal(advanceDate('2027-01-31', 'monthly'), '2027-02-28')
assert.equal(advanceDate('2026-12-14', 'monthly'), '2027-01-14')
assert.equal(advanceDate('2028-02-29', 'yearly'), '2029-02-28')
assert.equal(advanceDate('2026-12-28', 'weekly'), '2027-01-04')
assert.equal(advanceDate('2026-12-28', 'once'), '2026-12-28')

const dues = upcomingDues([
  { id: 'a', title: 'TNB', amount: 130, due_date: '2026-12-14', frequency: 'monthly' },          // overdue + again in the window
  { id: 'b', title: 'HSBC 信用卡还款', amount: 719, due_date: '2026-12-26', frequency: 'monthly' },  // live card balance wins
  { id: 'c', title: 'Road tax', amount: 90, due_date: '2027-03-01', frequency: 'yearly' },        // outside
], [{ name: 'HSBC', balance: -2942.8 }], '2027-01-23')
assert.deepEqual(dues.map(d => [d.id, d.date, d.amount, d.next]), [
  ['a', '2026-12-14', 130, true], ['b', '2026-12-26', 2942.8, true], ['a', '2027-01-14', 130, false]])

assert.deepEqual(verdict(100, 150, 0), { level: 'ok', amount: 50 })
assert.deepEqual(verdict(100, 60, 500), { level: 'borrow', amount: 40 })
assert.deepEqual(verdict(100, 60, 10), { level: 'short', amount: 30 })

const row = (type, merchant_name, amount, extra = {}) => ({ id: merchant_name + amount, type, merchant_name, amount, description: null,
  transaction_date: '2026-08-01', account_name: 'Bank A', to_account_name: null, ledger: 'business',
  expense_category: type === 'expense' ? 'other_expense' : null, income_category: type === 'income' ? 'other_income' : null, ...extra })
const groups = groupRows([
  row('expense', 'ACMEPARTS SDN. BHD.', 100), row('expense', 'Acmeparts Sdn Bhd', 50), row('expense', 'Vcm ACMEPARTS SDN. BHD.', 25),
  row('expense', 'Vcm', 7), row('income', 'ACMEPARTS SDN. BHD.', 3),
])
assert.deepEqual(groups.map(g => [g.key, g.type, g.total, g.rows.length]), [
  ['acmeparts', 'expense', 175, 3], ['vcm', 'expense', 7, 1], ['acmeparts', 'income', 3, 1]])
for (const g of groups) for (const r of g.rows) assert.ok(r.merchant_name.toLowerCase().includes(tidyKey(r)), 'key must work as a rule pattern')

assert.deepEqual(tidyPatch(row('expense', 'x', 1), OWN_TRANSFER), { type: 'transfer', expense_category: null, income_category: null, account_name: 'Bank A', to_account_name: null })
assert.deepEqual(tidyPatch(row('income', 'x', 1), OWN_TRANSFER), { type: 'transfer', expense_category: null, income_category: null, account_name: '', to_account_name: 'Bank A' })
assert.equal(tidyPatch(row('income', 'x', 1), 'sales').income_category, 'sales')
assert.equal(suggest(groupRows([row('expense', 'Director withdrawal TAN AH KOW', 9)])[0], ['Tan Ah Kow']), OWN_TRANSFER)
assert.equal(suggest(groupRows([row('income', "PAYMENT REC'D WITH THANKS-DUITNOW", 9)])[0], []), OWN_TRANSFER)

// ── money.ts ──
const { netWorth, flow, reconcile, holdingFromTrades } = await import('./money.ts')
const acc = [{ balance: 1000, include_in_net_worth: true }, { balance: -300, include_in_net_worth: true }, { balance: 9999, include_in_net_worth: false }]
assert.deepEqual(netWorth(acc, [], []), { total: 700, have: 1000, owe: 300, things: 0, loans: 0, complete: true })
assert.deepEqual(netWorth(acc, [], [{ outstanding_balance: 350000 }]), { total: 700, have: 1000, owe: 300, things: 0, loans: 350000, complete: false }, 'mortgage without its house')
assert.equal(netWorth(acc, [{ estimated_value: 500000 }], [{ outstanding_balance: 350000 }]).total, 150700)
assert.deepEqual(flow([{ type: 'income', amount: 5000, income_category: 'salary' }, { type: 'expense', amount: 200 }, { type: 'income', amount: 50, income_category: 'refund' },
  { type: 'transfer', amount: 900 }, { type: 'expense', amount: 10, currency: 'USD' }]), { income: 5000, expense: 150 }, 'a refund lowers spending, a transfer is neither')
const st = [{ type: 'income', amount: 500, account_name: 'A' }, { type: 'expense', amount: 120.1, account_name: 'A' }, { type: 'transfer', amount: 80, account_name: 'A', to_account_name: 'B' }, { type: 'transfer', amount: 30, account_name: '', to_account_name: 'A' }]
assert.equal(reconcile(st, 'A', 1000, 1329.9, false).diff, 0)
assert.equal(Math.abs(reconcile(st.slice(1), 'A', 1000, 1329.9, false).diff), 500, 'a missed row shows as the difference')
assert.equal(reconcile(st, 'A', null, 5, false), null)
assert.equal(reconcile([{ type: 'expense', amount: 100, account_name: 'Card' }, { type: 'transfer', amount: 400, account_name: 'A', to_account_name: 'Card' }], 'Card', 400, 100, true).diff, 0, 'a card prints what is owed as a plus')
const T = (trade_type, shares, price_per_share, trade_date, fees = 0) => ({ trade_type, shares, price_per_share, fees, trade_date })
assert.deepEqual(holdingFromTrades([T('sell', 50, 20, '2026-03-01'), T('buy', 100, 10, '2026-01-01'), T('buy', 100, 12, '2026-02-01')]), { shares: 150, avgCost: 11 }, 'selling does not change the average cost')

// ── loans ──
const { instalmentsDue, balanceAfter } = await import('./loan-math.ts')
const { pickLoan } = await import('./loan-payment-detect.ts')
assert.equal(instalmentsDue('2026-07-04', 400, '2026-12-24'), 6)
assert.equal(instalmentsDue('2026-07-29', 98, '2026-12-24'), 5)
assert.equal(instalmentsDue('2027-01-04', 400, '2026-12-24'), 0)
const home = { name: 'Home loan', lender_name: 'Bank Z', monthly_payment: 1600, next_payment_date: '2026-07-04', outstanding_balance: 350000, principal_amount: 400000, interest_rate: 4, tenure_months: 420, remaining_months: 400, start_date: '2025-01-04', interest_method: 'reducing_balance' }
const car = { ...home, name: 'Car loan', lender_name: 'Bank Y', monthly_payment: 1620, next_payment_date: '2026-07-29' }
const one = balanceAfter(home, 1)
assert.ok(Math.abs(one - (350000 - (1600 - 350000 * 0.04 / 12))) < 0.02, 'interest first, the rest is principal')
const pay = (amount, transaction_date, description) => ({ amount, transaction_date, description, merchant_name: null })
assert.equal(pickLoan(pay(1600, '2026-07-03', 'IBG BANK Z LOAN'), [car, home])?.name, 'Home loan')
assert.equal(pickLoan(pay(1610, '2026-08-01', 'BANK Y HP'), [home, car])?.name, 'Car loan', 'the name wins over the closer amount')
assert.equal(pickLoan(pay(1600, '2026-05-04', 'IBG BANK Z LOAN'), [home]), null, 'already inside the balance')
assert.equal(pickLoan(pay(40, '2026-08-01', 'BANK Z fee'), [home, car]), null)

// ── payroll and tax ──
const P = await import('./epf-socso.ts'), X = await import('./tax-calc.ts')
assert.deepEqual([P.calcSocsoEmployee(8000), P.calcEisEmployee(8000), P.calcSocsoEmployee(3000), P.calcLindung24(3000)], [29.75, 11.9, 14.75, 22.15], 'PERKESO table, RM6,000 ceiling')
assert.deepEqual([P.calcEpfEmployee(5000), P.calcEpfEmployer(5000), P.calcEpfEmployer(6000)], [550, 650, 720], 'EPF: 11 %, 13 % up to RM5,000, 12 % above')
assert.equal(X.calcIncomeTax(35000), 600)
assert.equal(X.calcIncomeTax(50000), 1500)
X.TAX_BRACKETS.slice(1).forEach((b, i) => assert.equal(X.calcIncomeTax(b.from), b.cumulative, `bracket ${i + 1} adds up`))
const low = X.calcTaxSummary(44000, [{ category: 'zakat_fitrah', claimed_amount: 100 }])
assert.deepEqual([low.chargeableIncome, low.rebate, low.estimatedTax], [35000, 500, 100], 'RM9,000 automatic; RM400 rebate and zakat come off the tax')
assert.equal(X.calcPcb(3000, 330).monthlyPcb, 0)
assert.ok(X.calcPcb(8000, 880).monthlyPcb > X.calcPcb(8000, 880, true).monthlyPcb)

// ── Telegram button, transfer pairs ──
const { encodeTxn, decodeTxn } = await import('./telegram-callback.ts')
const tg = { type: 'expense', amount: 1234567.89, category: 'marketplace_payout', name: '很长很长很长很长的商家名字 | Sdn Bhd', date: '2026-12-31', ledger: 'business', isTax: true }
assert.ok(Buffer.byteLength(`save|${encodeTxn(tg)}`) <= 64)
const back = decodeTxn(encodeTxn(tg), 2027)
assert.deepEqual([back.category, back.date, back.amount, back.ledger, back.isTax], ['marketplace_payout', '2026-12-31', 1234567.89, 'business', true])
assert.equal(decodeTxn('e|12.00|restaurant|Kopi|12-24|p0', 2026).date, '2026-12-24', 'a button sent before the update still works')
assert.equal(decodeTxn('e|x', 2026), null)
const { matchTransfersInBatch } = await import('./transfer-match.ts')
const leg = (type, account_name, description) => ({ type, amount: 50, account_name, description, merchant_name: null, transaction_date: '2026-08-01', confidence: 1,
  expense_category: type === 'expense' ? 'other_expense' : null, income_category: type === 'income' ? 'other_income' : null })
assert.equal(matchTransfersInBatch([leg('expense', 'A', 'Ah Meng'), leg('income', 'B', 'Ah Lian')]).mergedCount, 0, 'two unknown rows are not a transfer')
assert.equal(matchTransfersInBatch([leg('expense', 'A', 'DuitNow to B'), leg('income', 'B', 'Credit')]).mergedCount, 1)
console.log('logic: all checks passed')
