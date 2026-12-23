// node lib/utils/logic.test.mjs   (Node 24 runs the .ts files as they are)
import assert from 'node:assert/strict'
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
console.log('logic: all checks passed')
