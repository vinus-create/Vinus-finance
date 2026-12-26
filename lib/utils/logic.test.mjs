// node lib/utils/logic.test.mjs   (Node 24 runs the .ts files as they are)
import assert from 'node:assert/strict'
import '../../scripts/ts-imports.mjs'
const { advanceDate, upcomingDues, verdict } = await import('./outlook.ts')
const { groupRows, tidyKey, tidyPatch, suggest, OWN_TRANSFER } = await import('./tidy.ts')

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

assert.deepEqual(verdict(100, 150, 0), { level: 'ok', amount: 50, who: 'personal' })
assert.deepEqual(verdict(100, 60, 500), { level: 'borrow', amount: 40, who: 'personal' })
assert.deepEqual(verdict(100, 60, 10), { level: 'short', amount: 30, who: 'personal' })
assert.deepEqual(verdict(100, 60, 500, 480), { level: 'short', amount: 20, who: 'personal' }, 'the shop pays its own bills first')
assert.deepEqual(verdict(100, 300, 50, 200), { level: 'borrow', amount: 150, who: 'business' }, 'the shop is the one that is short')
assert.deepEqual(verdict(100, 60, -500), { level: 'short', amount: 40, who: 'personal' }, 'an overdrawn shop with nothing to pay does not make it worse')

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

// ── income that is really a transfer: the money still comes in ──
const { asType } = await import('./statement-rows.ts')
const came = { type: 'income', account_name: 'CIMB', to_account_name: null, expense_category: null, income_category: 'refund' }
assert.deepEqual(asType(came, 'transfer'), { type: 'transfer', account_name: '', to_account_name: 'CIMB', expense_category: null, income_category: null })
assert.deepEqual(asType(asType(came, 'transfer'), 'income'), { ...came, income_category: 'other_income' }, 'and back')
assert.deepEqual(asType({ ...came, type: 'expense' }, 'transfer').account_name, 'CIMB', 'spending leaves the account')
assert.deepEqual(asType({ ...came, type: 'transfer', account_name: 'A', to_account_name: 'B' }, 'expense').account_name, 'A')

// ── Telegram button (transfer pairs and the two books: books.test.mjs) ──
const { encodeTxn, decodeTxn } = await import('./telegram-callback.ts')
const tg = { type: 'expense', amount: 1234567.89, category: 'marketplace_payout', name: '很长很长很长很长的商家名字 | Sdn Bhd', date: '2026-12-31', ledger: 'business', isTax: true }
assert.ok(Buffer.byteLength(`save|${encodeTxn(tg)}`) <= 64)
const back = decodeTxn(encodeTxn(tg), 2027)
assert.deepEqual([back.category, back.date, back.amount, back.ledger, back.isTax], ['marketplace_payout', '2026-12-31', 1234567.89, 'business', true])
assert.equal(decodeTxn('e|12.00|restaurant|Kopi|12-24|p0', 2026).date, '2026-12-24', 'a button sent before the update still works')
assert.equal(decodeTxn('e|x', 2026), null)
// ── manual-match.ts: the same purchase typed in and printed on the statement ──
const { matchManualEntries } = await import('./manual-match.ts')
const bank = (d, amount, description, type = 'expense', extra = {}) => ({ type, amount, transaction_date: d, description, merchant_name: null, account_name: 'Maybank', to_account_name: null, reference_number: 'R1', ...extra })
const typed = (id, d, amount, merchant_name, extra = {}) => ({ id, type: 'expense', amount, transaction_date: d, merchant_name, description: null, account_name: 'Cash', to_account_name: null, printedOn: null, dedup_hash: null, ...extra })
const mm = (inc, ex, o = {}) => matchManualEntries(inc, ex, { account: 'Maybank', accountIsCash: false, lastStatementDate: '2026-10-31', ...o })
let r = mm([bank('2026-11-05', 88.5, 'POS LOTUS PENANG'), bank('2026-11-05', 20, 'SHELL')], [typed('a', '2026-11-03', 88.5, 'Lotus')])
assert.deepEqual([r.rows.length, r.merges[0]?.id, r.merges[0]?.patch.account_name, r.merges[0]?.patch.transaction_date, r.merges[0]?.patch.merchant_name], [1, 'a', 'Maybank', '2026-11-05', 'Lotus'])
assert.equal(mm([bank('2026-11-05', 10, 'KEDAI KOPI')], [typed('a', '2026-11-05', 10, 'Mamak')]).merges.length, 0, 'same amount alone proves nothing')
assert.equal(mm([bank('2026-11-05', 43.27, 'SPAY 0193')], [typed('a', '2026-11-05', 43.27, 'Shopee')]).merges.length, 1, '43.27 cannot be paid in cash')
assert.equal(mm([bank('2026-11-09', 88.5, 'LOTUS')], [typed('a', '2026-11-03', 88.5, 'Lotus')]).merges.length, 0, 'six days apart')
assert.equal(mm([bank('2026-11-05', 88.5, 'LOTUS')], [typed('a', '2026-11-05', 88.5, 'Lotus', { printedOn: 'CIMB' })]).merges.length, 0, 'what another statement printed is not typed')
r = mm([bank('2026-11-02', 10, 'GRAB RIDE'), bank('2026-11-03', 10, 'GRAB RIDE')], [typed('a', '2026-11-02', 10, 'Grab')])
assert.deepEqual([r.rows.length, r.merges.length], [1, 1], 'one typed row takes one line only')
assert.equal(mm([bank('2026-11-01', 10, 'GRAB')], [typed('a', '2026-10-30', 10, 'Grab', { account_name: 'Maybank' })]).merges.length, 0, 'already covered by the last statement')
assert.equal(mm([bank('2026-11-06', 130, 'JOMPAY TNB')], [typed('a', '2026-11-05', 130, 'TNB', { account_name: 'Maybank' })]).merges.length, 1, 'bill paid in the app')
r = mm([bank('2026-11-06', 50, 'DUITNOW FROM ALI', 'income')], [typed('a', '2026-11-05', 50, 'Ali 还钱', { type: 'transfer', account_name: '', to_account_name: 'Maybank' })])
assert.deepEqual([r.rows.length, r.merges[0]?.patch.account_name], [0, ''], 'money a friend paid back stays a transfer')
assert.equal(mm([bank('2026-11-06', 50, 'ALI', 'income')], [typed('a', '2026-11-05', 50, 'Ali', { account_name: 'Maybank' })]).merges.length, 0, 'in is not out')
// the statement's own account needs no word: every payment stands on it, whatever the bank calls it
const here = (id, d, amount, name, extra = {}) => typed(id, d, amount, name, { account_name: 'Maybank', ...extra })
r = mm([bank('2026-11-05', 118, 'DR-ECP')], [here('a', '2026-11-05', 118, 'TNB')])
assert.deepEqual([r.rows.length, r.merges[0]?.patch.merchant_name, r.merges[0]?.patch.description], [0, 'TNB', 'DR-ECP'], 'my name for it stays, and the words that find the line again')
r = mm([bank('2026-11-06', 118, 'KEDAI'), bank('2026-11-05', 118, 'DR-ECP'), bank('2026-11-05', 118, 'SHOPEE MY')], [here('a', '2026-11-05', 118, 'Shopee'), here('b', '2026-11-05', 118, 'TNB')])
assert.deepEqual([r.rows.map(t => t.description), r.merges.map(m => [m.id, m.patch.description])], [['KEDAI'], [['a', 'SHOPEE MY'], ['b', 'DR-ECP']]], 'the name first, then the same day, then the day after')
assert.equal(mm([bank('2026-11-07', 118, 'DR-ECP')], [here('a', '2026-11-05', 118, 'TNB')]).merges.length, 0, 'two days and no word')
assert.equal(mm([bank('2026-11-05', 118, 'DR-ECP')], [here('a', '2026-11-05', 118, 'TNB', { currency: 'USD' })]).merges.length, 0, 'another currency')
assert.equal(mm([bank('2026-11-05', 900, 'HOUSE LOAN')], [here('a', '2026-11-05', 900, null, { type: 'transfer', to_account_name: 'CIMB' })]).merges.length, 0, 'to my own bank or a bill? transfer-match.ts asks')
assert.equal(mm([bank('2026-07-05', 118, 'DR-ECP')], [here('a', '2026-07-05', 118, 'TNB'), here('b', '2026-07-04', 118, 'TNB')]).merges[0]?.id, 'a', 'July imported after October: its own days are still waiting, the day before is not')

// ── what the import could not be sure of is asked on /tidy ──
const { typedTwice } = await import('./manual-match.ts')
const twice = (...rows) => typedTwice(rows).map(t => [t.keep.id, t.drop[0].id, t.patch.merchant_name, t.patch.expense_category])
const onPaper = (id, d, amount, name, extra = {}) => typed(id, d, amount, name, { account_name: 'Card', printedOn: 'Card', expense_category: 'other_expense', ...extra })
assert.deepEqual(twice(onPaper('p', '2026-06-14', 47.2, 'REST SAYUR'), typed('t', '2026-06-14', 47.2, 'TILL BRAND', { expense_category: 'restaurant' })), [['p', 't', 'TILL BRAND', 'restaurant']], 'paid with the card, typed as cash under another name')
assert.deepEqual(twice(onPaper('p', '2026-06-14', 5, 'KEDAI'), typed('t', '2026-06-14', 5, 'Kopi'), onPaper('q', '2026-06-14', 47.2, 'A'), typed('u', '2026-06-16', 47.2, 'B')), [], 'two coffees; two days apart')
assert.deepEqual(twice(onPaper('p', '2026-06-14', 5, 'KEDAI'), onPaper('z', '2026-06-30', 1, 'x'), typed('t', '2026-06-12', 5, 'Kopi', { account_name: 'Card' })), [['p', 't', 'Kopi', 'other_expense']], 'typed on the card itself when its statement was already there')
assert.deepEqual(twice(onPaper('p', '2026-06-14', 5, 'KEDAI'), typed('t', '2026-06-15', 5, 'Kopi', { account_name: 'Card' })), [], 'its statement has not come yet')
assert.equal(twice(onPaper('p', '2026-06-14', 47.2, 'A'), typed('t', '2026-06-14', 47.2, 'B'), typed('u', '2026-06-14', 47.2, 'C')).length, 1, 'one printed line, one question')

// ── daily.ts: the 08:00 message ──
const { duesToMention, staleAccounts, dailyMessage, paidButton, readPaidButton, msgLang } = await import('../notifications/daily.ts')
const rem = (id, due_date, days_before = 3, title = id, amount = 100) => ({ id, title, amount, due_date, frequency: 'monthly', days_before })
const on = today => duesToMention([rem('soon', '2026-12-27'), rem('today', '2026-12-24'), rem('late1', '2026-12-23'), rem('late2', '2026-12-22'), rem('late14', '2026-12-10'), rem('far', '2026-12-30')], [], today).map(d => d.id)
assert.deepEqual(on('2026-12-24'), ['late14', 'late1', 'today', 'soon'], 'two days late stays quiet')
assert.equal(duesToMention([rem('c', '2026-12-24', 3, 'HSBC 还款')], [{ name: 'HSBC', balance: 0 }], '2026-12-24').length, 0, 'a card that owes nothing')
assert.equal(staleAccounts([{ name: 'A', last: '2026-09-29' }, { name: 'B', last: null }, { name: 'C', last: '2026-12-20' }], '2026-12-28', '2026-11-23').length, 1)
assert.equal(staleAccounts([{ name: 'A', last: '2026-09-29' }], '2026-12-24', '2026-11-19').length, 0, 'Mondays only')
const msg = dailyMessage(duesToMention([rem('TNB', '2026-12-21')], [], '2026-12-24'), [{ name: 'My_Bank', last: '2026-09-29' }], 'zh')
assert.ok(msg.includes('TNB  RM 100.00 · 过了 3 天') && msg.includes('My_Bank · 只到 29/9'), msg)
assert.equal(dailyMessage([], [], 'en'), null, 'silent when there is nothing to say')
const btn = { id: '11111111-1111-4111-8111-111111111111', date: '2026-12-21' }
assert.deepEqual(readPaidButton(paidButton(btn)), btn); assert.ok(paidButton(btn).length <= 64); assert.equal(readPaidButton('save|e|1'), null)
assert.deepEqual([msgLang('zh'), msgLang('ms-MY'), msgLang(null)], ['zh', 'en', 'en'])

// ── pnl.ts: the business book ──
const { profitAndLoss } = await import('./pnl.ts')
const biz = (type, amount, cat, extra = {}) => ({ type, amount, transaction_date: '2026-08-01', expense_category: type === 'expense' ? cat : null, income_category: type === 'income' ? cat : null, ...extra })
const pl = profitAndLoss([biz('income', 10000, 'marketplace_payout'), biz('income', 500, 'other_income'), biz('income', 200, 'refund'), biz('income', 3000, 'epf_withdrawal'),
  biz('expense', 6000, 'stock_purchase'), biz('expense', 800, 'advertising'), biz('expense', 1000, 'rent_mortgage'), biz('expense', 90, 'custom_x'),
  biz('expense', 700, 'income_tax'), biz('expense', 400, 'loan_repayment'), biz('transfer', 5000, null), biz('expense', 99, 'advertising', { currency: 'USD' })])
assert.deepEqual([pl.revenue, pl.stock, pl.gross, pl.costs.ads, pl.costs.premises, pl.costs.other, pl.net], [10500, 5800, 4700, 800, 1000, 90, 2810])
assert.deepEqual([pl.outside, pl.unsorted], [{ tax: 700, loan: 400, invest: 0, borrowed: 0 }, 1], 'tax and loan are not running costs')

// ── shops.ts: what HQ sent, ticked off against the bank ──
const { shopParts, perShop, loanMoney } = await import('./shops.ts')
const { addUp } = await import('./pnl.ts')
const august = { at: '2026-09-05', goods: 300, payouts: [['2026-08-05', 'Shopee', 900], ['2026-08-12', 'Shopee', 900], ['2026-08-19', 'TikTok', 250.1], ['2026-08-24', 'Lazada', 77.7], ['2026-08-31', 'Lazada', 60]],
  shops: [{ name: 'Shopee', currency: 'MYR', rate: 1, sales: 1000, fees: -200, shipping: -10, ads: -90, other: 5, loan: 500 }, { name: 'Shopee SG', currency: 'SGD', rate: 3, sales: 100, fees: -10, shipping: -5, ads: 0, other: 0 }] }
const september = { ...august, payouts: [['2026-09-02', 'Shopee', 400]], shops: [{ ...august.shops[0], loan: -150 }, august.shops[1]] }
const parts = shopParts({ '2026-07': { ...september, goods: null }, '2026-08': august, '2026-09': september },
  [['a', '900.00', '2026-08-06'], ['b', 900, '2026-08-05'], ['late', 77.7, '2026-08-26'], ['old', 250.1, '2026-08-01']].map(([id, amount, transaction_date]) => ({ id, amount, transaction_date })))
assert.deepEqual([[...parts['2026-08'].arrived], parts['2026-08'].found, parts['2026-08'].lost], [['b', 'late'], 2, [august.payouts[1], august.payouts[2]]], 'one bank row per payout, on the day or up to a week later; the 31st comes with the next statement')
assert.deepEqual([parts['2026-07'], parts['2026-08'].waiting, parts['2026-09'].waiting], [undefined, false, true], 'no statement and no cost of goods: the month says nothing')
const aug = profitAndLoss([biz('income', 900, 'business_income', { id: 'b' }), biz('income', 500, 'business_income', { id: 'x', description: 'VISA PAYMENTS LIMIT' }), biz('income', 60, 'business_income', { id: 'y', description: 'HITPAY' }),
  biz('expense', 400, 'stock_purchase'), biz('expense', 10, 'platform_fee')], parts['2026-08'])
assert.deepEqual([aug.revenue, aug.stock, aug.costs.fees, aug.costs.ads, aug.costs.shipping, aug.costs.adjust, aug.net, aug.outside.borrowed], [1360, 400, 240, 90, 25, -5, 610, 500], 'sales, not payouts; a loan is not income')
const sep = profitAndLoss([], parts['2026-09'])
assert.deepEqual([sep.stock, sep.net, sep.outside.loan, sep.estimated], [300, 660, 150, true])
assert.deepEqual([addUp([aug, sep]).net, addUp([aug, sep]).estimated, addUp([]).net], [1270, true, 0])
assert.deepEqual([perShop([august, null]), loanMoney(august)], [[{ name: 'Shopee', sold: 1000, kept: 705 }, { name: 'Shopee SG', sold: 300, kept: 255 }], 500])

// ── zip.ts: read back the way an unzip program does, from the index at the end ──
const { zip } = await import('./zip.ts')
const { crc32 } = await import('node:zlib')
const inside = [['单据/kedai.txt', '123456789'], ['empty.csv', '']].map(([name, s]) => ({ name, data: new TextEncoder().encode(s) }))
const z = Buffer.from(await zip(inside, new Date(2026, 11, 25, 21, 30, 10)).arrayBuffer()), end = z.length - 22
assert.deepEqual([z.readUInt32LE(end), z.readUInt16LE(end + 10), z.readUInt32LE(end + 12) + z.readUInt32LE(end + 16)], [0x06054b50, 2, end])
let entry = z.readUInt32LE(end + 16)
for (const f of inside) {
  const [n, at] = [z.readUInt16LE(entry + 28), z.readUInt32LE(entry + 42)], from = at + 30 + z.readUInt16LE(at + 26)
  assert.deepEqual([z.readUInt32LE(entry), z.readUInt32LE(at), z.toString('utf8', entry + 46, entry + 46 + n), z.readUInt32LE(entry + 16), z.toString('utf8', from, from + z.readUInt32LE(at + 18))],
    [0x02014b50, 0x04034b50, f.name, crc32(f.data), new TextDecoder().decode(f.data)])
  entry += 46 + n
}
assert.deepEqual([z.readUInt16LE(12), z.readUInt16LE(10)], [(2026 - 1980) << 9 | 12 << 5 | 25, 21 << 11 | 30 << 5 | 5], 'date and time as DOS writes them')

// ── tax-pack.ts ──
const { taxPack } = await import('./tax-pack.ts')
const packRow = (id, amount, expense_category, more = {}) => ({ id, type: 'expense', amount, currency: 'MYR', transaction_date: '2026-03-05', merchant_name: id, description: null, expense_category, ledger: 'personal', is_tax_deductible: true, tax_relief_id: null, receipt_url: null, ...more })
const yearRows = [packRow('<script>alert(1)</script>', 100, 'books', { receipt_url: 'u/1.jpg' }), packRow('Gym', 1200, 'gym'), packRow('Clinic', 50, 'medical'), packRow('Dinner', 80, 'restaurant', { is_tax_deductible: false, receipt_url: 'u/2.jpg' }),
  packRow('A/B: "Stock" #1', 400, 'stock_purchase', { ledger: 'business', is_tax_deductible: false, receipt_url: 'u/3.jpg' }), packRow('A/B: "Stock" #1', 400, 'stock_purchase', { ledger: 'business', is_tax_deductible: false, receipt_url: 'u/4.jpg', id: 'again' })]
const packed = taxPack({ year: 2026, lang: 'zh', L: (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]), today: '2026-12-25', rows: yearRows, months: Array.from({ length: 12 }, (_, i) => i === 2 ? aug : profitAndLoss([])), drawings: Array.from({ length: 12 }, (_, i) => i === 2 ? 6000 : 0),
  person: { name: 'Tan & Sons', taxNumber: null, form: 'B', company: 'Shop', ssm: null }, saved: [{ category: 'medical_insurance', claimed_amount: 5000, linked_transaction_ids: null }], paid: [{ payment_type: 'cp500', installment: 1, amount: 500, payment_date: '2026-03-30' }] })
assert.deepEqual(packed.photos, [['tax-relief/2026-03-05 RM100.00 script alert(1) script', 1], ['business/2026-03-05 RM400.00 A B Stock #1', 3], ['business/2026-03-05 RM400.00 A B Stock #1 (2)', 4]].map(([n, i]) => ({ name: `receipts/${n}.jpg`, path: `u/${i}.jpg` })), 'no dinner, no names Windows refuses, no two alike')
const summary = packed.files[0].text
assert.ok(!summary.includes('<script') && summary.includes('Tan &#38; Sons') && summary.includes('href="receipts/tax-relief/2026-03-05%20RM100.00%20script%20alert(1)%20script.jpg"'))
assert.ok(summary.includes('5,100.00') && !summary.includes('6,300.00'), '100 books + 1,000 of 1,200 gym + 4,000 of 5,000 insurance; the clinic is only a maybe')
assert.deepEqual([packed.missing, packed.files.map(f => f.name)], [2, ['1-summary.html', '2-tax-reliefs.csv', '3-business-profit.csv', '4-all-transactions.csv']])
assert.match(packed.files[2].text, /Net profit,0,0,610,/)
assert.match(packed.files[2].text, /drawings \(net\),0,0,-6000,/, 'what the owner takes is no cost')

// ── recurring.ts ──
const { findRecurring } = await import('./recurring.ts')
const paid = (merchant_name, amount, ...dates) => dates.map(d => ({ merchant_name, description: null, amount, transaction_date: d, expense_category: 'subscription', account_name: 'Card' }))
const months3 = ['2026-07-05', '2026-08-05', '2026-09-05']
const found = findRecurring([...paid('NETFLIX.COM', 54.9, ...months3), ...paid('Kopitiam', 8, '2026-07-01', '2026-07-09', '2026-08-02', '2026-08-20', '2026-09-03', '2026-09-20'),
  ...paid('Old Gym', 99, '2026-03-01', '2026-04-01', '2026-05-01'), ...paid('Unifi', 139, ...months3), ...paid('Twice', 20, '2026-08-01', '2026-09-01')], ['Unifi / Internet', 'TNB'])
assert.deepEqual(found.map(f => [f.key, f.amount, f.day, f.months]), [['netflix.com', 54.9, 5, 3]], 'not coffee, not a stopped gym, not a known bill, not two months')
const tnb = [120, 151, 133].map((a, i) => ({ merchant_name: 'TENAGA', description: null, amount: a, transaction_date: months3[i], expense_category: 'electricity_tnb', account_name: 'Bank' }))
assert.equal(findRecurring([...tnb, { ...tnb[0], merchant_name: 'Coffee', transaction_date: '2026-12-24', account_name: 'Cash' }], []).length, 1, 'a cash row in December does not stop a bill whose statements end in September')
assert.equal(findRecurring(tnb, []).length, 1, 'a power bill moves'); assert.equal(findRecurring(tnb.map(r => ({ ...r, expense_category: 'grocery' })), []).length, 0)

// ── receivable.ts ──
const { repay, payments } = await import('./receivable.ts')
const part = repay({ amount: 300, notes: 'for the flight' }, 100.1, '2026-12-01', 'Bank A')
assert.deepEqual([part.amount, part.is_paid], [199.9, false])
const done = repay(part, 199.9, '2026-12-24', 'Bank A')
assert.deepEqual([done.amount, done.is_paid, done.paid_date, payments(done.notes).length], [300, true, '2026-12-24', 2])
assert.equal(repay({ amount: 50, notes: null }, 60, '2026-12-24', ''), null, 'more than is owed'); assert.equal(repay({ amount: 50, notes: null }, 0, '2026-12-24', ''), null)


// ── tax-auto.ts: reliefs come from the transactions themselves ──
const { reliefsFromTxns, mergeReliefs } = await import('./tax-auto.ts')
const spent = (expense_category, amount, extra = {}) => ({ type: 'expense', expense_category, amount, currency: 'MYR', ledger: 'personal', is_tax_deductible: true, ...extra })
const rel = reliefsFromTxns([spent('education', '1000.10'), spent('education', 0.2), spent('gym', 50), spent('medical', 80), spent('restaurant', 9),
  spent('education', 7, { is_tax_deductible: false }), spent('education', 7, { ledger: 'business' }), spent('education', 7, { currency: 'USD' }), spent('education', 7, { type: 'income' })])
assert.deepEqual(rel.auto, { self_education: { amount: 1000.3, count: 2 }, lifestyle_additional: { amount: 50, count: 1 } })
assert.deepEqual(rel.maybe, { serious_illness: { amount: 80, count: 1 } }, 'a clinic bill may or may not count, a person decides')
assert.deepEqual(mergeReliefs([{ category: 'self_education', claimed_amount: '500', linked_transaction_ids: null }, { category: 'lifestyle_additional', claimed_amount: 9999, linked_transaction_ids: ['x'] }], rel.auto).map(r => [r.category, r.manual, r.claimed_amount]),
  [['self_education', 500, 1500.3], ['lifestyle_additional', 0, 50]], 'typed amounts are added, an old running total is ignored')

// ── tax reliefs: the explanations name the same caps as the calculation (LHDN form TP1 1/2026) ──
const { RELIEF_META, totalRelief } = await import('./tax-calc.ts')
const { getReliefI18n, RELIEF_GROUPS } = await import('./tax-relief-i18n.ts')
for (const r of RELIEF_META) for (const lang of ['en', 'ms', 'zh']) {
  const said = getReliefI18n(r.category, lang)
  assert.ok(said.details.length > 1 && (r.cap === null || [said.desc, ...said.details].join(' ').includes(`RM ${r.cap.toLocaleString('en-US')}`)), `${r.category} ${lang}: the text does not name its cap of ${r.cap}`)
}
assert.deepEqual(RELIEF_GROUPS.flatMap(g => g.categories).sort(), RELIEF_META.map(r => r.category).sort(), 'every relief can be picked')
const claim = o => totalRelief(Object.entries(o).map(([category, claimed_amount]) => ({ category, claimed_amount })))
assert.equal(claim({ mental_health: 800, complete_medical_exam: 900 }), 1000, 'one limit for both')
assert.equal(claim({ mental_health: 1000, complete_medical_exam: 1000, serious_illness: 10000, vaccination: 500 }), 10000, 'a limit inside a limit is not taken off twice')
assert.equal(claim({ life_insurance_epf: 7000, epf_voluntary: 3000, dental: 5000 }), 8000)

// ── ai/clean.ts: what the AI answers is checked, not believed ──
const { readDate, readAmount, readTransactions, readStatement } = await import('../ai/clean.ts')
assert.deepEqual(['2026-03-16', '2026-16-03', '16/03/2026', '16-3-2026', '2026-03-16T10:00:00', '2026-02-30', '31/02/2026', 'today', '', null, 20260316].map(readDate),
  ['2026-03-16', '2026-03-16', '2026-03-16', '2026-03-16', '2026-03-16', null, null, null, null, null, null])
assert.deepEqual([12.345, -29, '1,234.50', 'RM 7.90', '-5.00', '', null, undefined, 'abc', NaN].map(readAmount), [12.35, 29, 1234.5, 7.9, 5, 0, 0, 0, 0, 0])
const [spoken] = readTransactions('```json\n{"type":"expense","amount":5,"expense_category":"nonsense"}\n```', false), [paper] = readTransactions('{"type":"nonsense","amount":5}', true)
assert.deepEqual([spoken.date_unknown, spoken.expense_category, paper.date_unknown, paper.type], [undefined, 'other_expense', true, 'expense'], 'typed without a date means today; a receipt without one is asked')
const stmtOf = rows => JSON.stringify({ account_info: { bank_name: 'X', statement_period_start: '2026-03-01', statement_period_end: '2026-03-31' }, transactions: rows.map(d => ({ type: 'expense', amount: 1, transaction_date: d })) })
assert.deepEqual(readStatement(stmtOf(['2026-03-12', '2026-12-03', '2026-02-10', '2025-03-12'])).transactions.map(t => !!t.date_unknown), [false, true, false, true], '3 December on a March statement is 12 March the wrong way round')
assert.equal(readStatement('{"transactions":[{"description":"OPENING BALANCE","amount":100,"transaction_date":"2026-03-01"}]}').transactions.length, 0)

// ── forecast.ts and cash.ts ──
const { usualMonth, forecast } = await import('./forecast.ts')
const { cashOnHand } = await import('./cash.ts')
const fr = (d, type, amount, extra = {}) => ({ transaction_date: d, type, amount, currency: 'MYR', expense_category: type === 'expense' ? 'restaurant' : null, income_category: type === 'income' ? 'salary' : null, ...extra })
const usual = usualMonth([fr('2026-08-01', 'income', 4000), fr('2026-09-01', 'income', 4200), fr('2026-09-02', 'expense', 1000), fr('2026-08-02', 'expense', 500), fr('2026-09-03', 'income', 100, { income_category: 'refund' }),
  fr('2026-09-05', 'expense', 1600, { expense_category: 'loan_repayment' }), fr('2026-09-06', 'expense', 700, { expense_category: 'investment' }), fr('2026-09-07', 'transfer', 900), fr('2026-12-02', 'expense', 9999), fr('2026-09-08', 'expense', 50, { currency: 'USD' })], '2026-12-25')
assert.deepEqual(usual, { months: 2, in: 4100, out: 700, last: '2026-09' }, 'bills with a date, money put aside and the running month stay out')
const flat = forecast({ today: '2026-12-25', days: 90, cash: 1000, monthlyIn: 0, monthlyOut: 0, dues: [{ date: '2026-12-01', amount: 100 }, { date: '2027-01-10', amount: 950 }, { date: '2027-02-01', amount: -200 }] })
assert.deepEqual([flat.points.length, flat.points[0].cash, flat.end, flat.low, flat.points[90].date], [91, 900, 150, { date: '2027-01-10', cash: -50 }, '2027-03-25'], 'overdue counts today; the lowest day is named')
assert.equal(forecast({ today: '2026-12-25', days: 365, cash: 0, monthlyIn: 1200, monthlyOut: 200, dues: [] }).end, 12000)
const acct = (name, account_type, balance, extra = {}) => ({ name, account_type, balance, include_in_net_worth: true, last_statement_date: '2026-12-01', updated_at: null, ...extra })
const hand = cashOnHand([acct('Bank', 'bank', 100), acct('Shop', 'bank', 900), acct('Old', 'ewallet', 5, { last_statement_date: '2026-06-30' }), acct('Fund', 'investment', 7000), acct('Card', 'credit_card', -50), acct('Hidden', 'bank', 1, { include_in_net_worth: false })],
  [{ account_name: 'Shop', transaction_date: '2026-12-02', ledger: 'business' }, { account_name: 'Bank', transaction_date: '2026-12-02', ledger: 'personal' }], '2026-11-20')
assert.deepEqual([hand.personal, hand.business, hand.cards.length, hand.stale.map(a => a.name), hand.oldest], [105, 900, 1, ['Old'], '2026-06-30'])
assert.equal(upcomingDues([{ id: 'w', title: 'Class', amount: 20, due_date: '2026-12-25', frequency: 'weekly' }], [], '2027-03-25').length, 13, 'every week for 90 days')

// ── stable row ids ──
const { stableId } = await import('./dedup.ts')
assert.equal(stableId('telegram', 4242, 7, 0), stableId('telegram', 4242, 7, 0))
assert.notEqual(stableId('telegram', 4242, 7, 0), stableId('telegram', 4242, 7, 1))
assert.match(stableId('x'), /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/)
console.log('logic: all checks passed')
