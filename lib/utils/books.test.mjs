// node lib/utils/books.test.mjs — my own money: transfers that find each other, and the shop's book next to mine
import assert from 'node:assert/strict'
import '../../scripts/ts-imports.mjs'
const { findMovements, isOwnMoney, mergePlan, myNames, normalizeStatementTransfers, ownMoneyTodo, singlePlan } = await import('./transfer-match.ts')
const { joinNew } = await import('./match-book.ts')
const { last4, namesAccount } = await import('./account-alias.ts')
const { accountBooks, asFlow, billBook, crossing, notPrintedYet, ofBook, shortNames, signed, whereItWent } = await import('./books.ts')

const acc = (name, account_type = 'bank', account_number = null, institution = null) => ({ id: name, name, account_type, account_number, institution })
const SHOP = 'Shop Bank (AH KOW TRADING)'
const accounts = [acc('Maybank (Personal)', 'bank', '1000-1234-5678'), acc('CIMB'), acc('Public Bank', 'bank', '3000000001'), acc(SHOP, 'bank', '8000000099'), acc('TNG eWallet', 'ewallet'), acc('TNG GO+', 'investment'), acc('UOB ONE', 'credit_card'), acc('HSBC', 'credit_card')]
const me = { accounts, names: myNames(['TAN AH KOW', 'Alice'], accounts) }
let n = 0
/** one line of the book; `on` = the statement it came from, null = typed */
const row = (type, account_name, words, day, amount = 5000, more = {}) => ({ id: `r${++n}`, type, amount, account_name, to_account_name: null, merchant_name: words, description: words, reference_number: null, transaction_date: `2026-05-${String(day).padStart(2, '0')}`,
  printedOn: account_name, expense_category: type === 'expense' ? 'other_expense' : null, income_category: type === 'income' ? 'other_income' : null, ledger: 'personal', ...more })
const move = (from, to, on, day, amount = 5000, more = {}) => row('transfer', from, null, day, amount, { to_account_name: to, printedOn: on, expense_category: null, income_category: null, ...more })
const found = (...rows) => findMovements(rows, me).map(m => [m.from, m.to, m.rows.length, m.sure])

// ── whose names are mine ──
assert.deepEqual(me.names, ['TAN AH KOW', 'AH KOW TRADING'], '"Personal" in brackets and one short word are nobody')

// ── bank A says out, bank B says in ──
assert.deepEqual(found(row('expense', 'Public Bank', 'DuitNow TAN AH KOW', 5), row('income', 'CIMB', 'IBG CREDIT TAN AH KOW', 6)), [['Public Bank', 'CIMB', 2, true]])
assert.deepEqual(found(row('expense', 'Public Bank', 'Transfer to CIMB', 5), row('income', 'CIMB', 'FUND TRANSFER', 5)), [['Public Bank', 'CIMB', 2, true]], 'one side names the other bank')
assert.deepEqual(found(row('expense', 'Public Bank', 'IBG TRF 1000 12345678', 5), row('income', 'Maybank (Personal)', 'CREDIT', 5)), [['Public Bank', 'Maybank (Personal)', 2, true]], 'the number says which account')
assert.deepEqual(found(move(SHOP, 'Public Bank', SHOP, 26, 6000), row('income', 'Public Bank', 'CR ADVICE', 26, 6000)), [[SHOP, 'Public Bank', 2, true]], 'the draw that was also booked as income')
assert.deepEqual(found(move('Public Bank', 'TNG eWallet', 'Public Bank', 5), row('expense', 'TNG eWallet', 'x', 5)), [], 'out of both ends is not one movement')
assert.deepEqual(found(move('Public Bank', 'TNG GO+', null, 5, 500), row('expense', 'Public Bank', 'Principal Fund', 5, 500, { expense_category: 'investment' })), [['Public Bank', 'TNG GO+', 2, true]], 'I typed the transfer; the bank calls it something else')
assert.deepEqual(found(row('expense', 'Public Bank', 'JOMPAY CARD UOB', 5, 900), row('income', 'UOB ONE', "PAYMENT REC'D WITH THANKS", 7, 900)), [['Public Bank', 'UOB ONE', 2, true]], 'a card is paid')

// ── what only looks like one ──
assert.deepEqual(found(row('expense', 'Public Bank', 'Ah Meng', 5), row('income', 'CIMB', 'Ah Lian', 5)), [], 'two unknown people')
assert.deepEqual(found(row('expense', SHOP, 'ACMEPARTS SDN BHD', 5), row('income', 'Public Bank', 'CR ADVICE', 5)), [], 'a supplier got the same amount that day')
assert.deepEqual(found(row('expense', SHOP, 'ACMEPARTS SDN BHD', 5), move('', 'Public Bank', 'Public Bank', 5)), [[SHOP, 'Public Bank', 2, false]], 'with an unknown other end it is asked, never done')
assert.deepEqual(found(row('expense', SHOP, 'SALARY TAN AH KOW', 5, 5000, { expense_category: 'staff_salary' }), row('income', 'Public Bank', 'SALARY', 5, 5000, { income_category: 'salary' })), [], 'a wage is a cost and income')
assert.deepEqual(found(row('expense', 'Public Bank', 'TAN AH KOW', 5), row('income', 'CIMB', 'TAN AH KOW', 15)), [], 'ten days apart')
assert.deepEqual(found(row('expense', 'Public Bank', 'TAN AH KOW', 5), row('income', 'CIMB', 'TAN AH KOW', 5, 5000.01)), [], 'one sen')
assert.deepEqual(found(row('expense', 'Public Bank', 'TAN AH KOW', 5), row('income', 'CIMB', 'TAN AH KOW', 5, 5000, { currency: 'SGD' })), [], 'another currency')
assert.deepEqual(found(move('CIMB', 'TNG eWallet', 'TNG eWallet', 5, 10), move('TNG eWallet', 'TNG GO+', 'TNG eWallet', 5, 10)), [], 'one statement never prints a movement twice')
assert.deepEqual(myNames(['MUHAMMAD AMIRUL BIN HASSAN'], []).length, 1)
assert.equal(isOwnMoney(row('expense', 'Public Bank', 'MUHAMMAD AMIRUL BIN RAZAK', 5), { accounts, names: ['MUHAMMAD AMIRUL BIN HASSAN'] }), false, 'the same first names, another man')
assert.equal(isOwnMoney(row('expense', 'Public Bank', 'TRANSFER MUHAMMAD AMIRUL BIN HA', 5), { accounts, names: ['MUHAMMAD AMIRUL BIN HASSAN'] }), true, 'the bank cut the line')

// ── a person has to say ──
assert.deepEqual(found(row('expense', 'Public Bank', 'INSTANT TRANSFER', 5, 1700), row('income', 'CIMB', 'IBFT CREDIT', 5, 1700)), [['Public Bank', 'CIMB', 2, false]])
assert.deepEqual(found(move('Public Bank', null, 'Public Bank', 5, 500, { merchant_name: 'Ah Meng', description: 'Lent to Ah Meng' }), row('income', 'CIMB', 'IBFT CREDIT', 6, 500)), [['Public Bank', 'CIMB', 2, false]], 'lent to a friend, and the same amount came in elsewhere')
assert.deepEqual(found(move('Public Bank', null, 'Public Bank', 5, 500, { description: 'Transfer to CIMB' }), row('income', 'CIMB', 'IBFT CREDIT', 6, 500)), [['Public Bank', 'CIMB', 2, true]])
// ── two of one amount: the better fit first, nobody is used twice ──
const twins = findMovements([row('expense', 'Public Bank', 'TAN AH KOW', 5), row('expense', 'Public Bank', 'TAN AH KOW', 8), row('income', 'CIMB', 'TAN AH KOW', 5), row('income', 'CIMB', 'TAN AH KOW', 8)], me)
assert.deepEqual(twins.map(m => new Set(m.rows.map(r => r.transaction_date)).size), [1, 1], 'the 5th with the 5th, the 8th with the 8th')
assert.equal(findMovements([row('expense', 'Public Bank', 'TAN AH KOW', 5), row('income', 'CIMB', 'TAN AH KOW', 5), row('income', 'CIMB', 'TAN AH KOW', 5)], me)[0].rows.length, 2, 'two lines of one statement stay two')

// ── one line alone ──
const own = (...a) => isOwnMoney(row(...a), me)
assert.ok(own('income', 'UOB ONE', 'PAYMENT - THANK YOU', 5) && own('income', 'TNG GO+', 'Auto Cash In', 5) && own('expense', 'Public Bank', 'CC CLEAR', 5) && own('income', 'Public Bank', 'DUITNOW AH KOW TRADING', 5))
assert.ok(!own('income', 'UOB ONE', 'GRAB REFUND PAYMENT', 5) && !own('income', 'Public Bank', 'PAYMENT INV 88', 5) && !own('expense', 'UOB ONE', 'AEON CREDIT CARD', 5) && !own('income', SHOP, 'AH KOW TRADING', 5), 'a refund, a customer, a purchase, its own name')
assert.ok(!own('expense', 'Public Bank', 'HOUSE LOAN PAYMENT TAN AH KOW', 5) && !own('expense', 'TNG eWallet', 'AH KOW TRADING', 5, 3.9, { expense_category: 'electronics' }), 'a bill with my name on it; something I bought in my own shop')
assert.deepEqual(singlePlan(row('income', 'Public Bank', 'AH KOW TRADING', 5), me).patch, { type: 'transfer', account_name: SHOP, to_account_name: 'Public Bank', expense_category: null, income_category: null, is_tax_deductible: false }, 'the company has one account, so the other end is known')
assert.deepEqual([singlePlan(row('income', 'HSBC', 'PAYMENT - THANK YOU', 5), me).patch.account_name, singlePlan(row('expense', 'Public Bank', 'CC CLEAR', 5), me).patch.to_account_name], ['', null], 'which one? the other statement will tell')

// ── the list on /tidy ──
const said = [row('expense', 'Public Bank', 'INSTANT TRANSFER', 5, 1700, { is_duplicate_override: true }), row('income', 'CIMB', 'IBFT CREDIT', 5, 1700, { is_duplicate_override: true })]
const todo = ownMoneyTodo([move(SHOP, 'Public Bank', SHOP, 26, 6000), row('income', 'Public Bank', 'CR ADVICE', 26, 6000), row('income', 'HSBC', 'PAYMENT - THANK YOU', 9, 500), row('expense', 'CIMB', 'KOPITIAM', 9, 12), ...said], me)
assert.deepEqual([todo.twice.length, todo.ask.length, todo.single.length, todo.same.length], [1, 0, 1, 0], 'what a person has answered is not asked again')
const meal = [row('expense', 'UOB ONE', 'REST SAYUR', 9, 47.2), row('expense', 'Cash', 'TILL BRAND', 9, 47.2, { printedOn: null })]
assert.deepEqual([ownMoneyTodo(meal, me).same.length, ownMoneyTodo(meal.map(r => ({ ...r, is_duplicate_override: true })), me).same.length], [1, 0], 'one meal, typed and printed: asked once')
const plan = mergePlan(todo.twice[0])
assert.deepEqual([plan.keep.printedOn, plan.drop.length, plan.patch.account_name, plan.patch.to_account_name], [SHOP, 1, SHOP, 'Public Bank'], 'the line of the bank it left stays')
assert.equal(ownMoneyTodo([{ ...plan.keep, ...plan.patch }], me).twice.length, 0, 'done is done')

// ── an import meets the book ──
const fresh = [row('income', 'CIMB', 'IBG CREDIT', 6, 800, { id: undefined })], book = [move('Public Bank', null, 'Public Bank', 5, 800), move('Public Bank', null, 'Public Bank', 5, 75)]
const [joined] = joinNew(fresh, book, 'CIMB', me)
assert.deepEqual([joined.from, joined.to, joined.old.id, joined.fresh.length], ['Public Bank', 'CIMB', book[0].id, 1])
// A → B → C, one amount, and the statement of B comes last
const via = (old, more = {}, day = 6) => joinNew([move('', 'CIMB', null, day, 900, { description: 'DUITNOW TAN AH KOW', ...more }), move('CIMB', null, null, 6, 900, { description: 'DUITNOW TAN AH KOW' })], [old], 'CIMB', me).map(m => [m.from, m.to, !!m.old, m.fresh.length])
const ac = (on, words, more) => move('Maybank (Personal)', 'Public Bank', on, on === 'Public Bank' ? 7 : 5, 900, { description: words, ...more })
assert.deepEqual(via(ac('Maybank (Personal)', 'DUITNOW TAN AH KOW')), [['Maybank (Personal)', 'CIMB', true, 1], ['CIMB', 'Public Bank', false, 1]], 'the row of A keeps the first half')
assert.deepEqual(via(ac('Public Bank', 'DUITNOW TAN AH KOW')), [['Maybank (Personal)', 'CIMB', false, 1], ['CIMB', 'Public Bank', true, 1]], 'the row of C keeps the second half')
assert.deepEqual(via(ac('Maybank (Personal)', 'TRANSFER TO PUBLIC BANK')), [], 'the bank says it went straight to C')
assert.deepEqual(via(ac(null, 'x')), [], 'what I typed stays as I typed it')
assert.deepEqual(via(ac('Maybank (Personal)', 'x', { is_duplicate_override: true })), [], 'a person has said so')
assert.deepEqual(via(ac('Maybank (Personal)', 'x'), {}, 8), [], 'out before it came in')
assert.deepEqual(via(ac('Maybank (Personal)', 'x'), { account_name: 'HSBC' }), [], 'it came from somewhere else')
assert.deepEqual(via(ac('Maybank (Personal)', 'x'), { description: 'Ah Meng' }), [], 'a friend paid me back')
assert.equal(joinNew([row('expense', 'CIMB', 'x', 6, 1)], [move('Public Bank', 'CIMB', 'Public Bank', 6, 700), row('income', 'CIMB', 'IBG', 6, 700)], 'CIMB', me).length, 0, 'two old rows are left to the owner')

// ── what the AI writes about transfers ──
const ai = [{ type: 'transfer', account_name: 'UOB', to_account_name: 'UOB', merchant_name: 'PAYMENT', description: '' }, { type: 'income', income_category: 'other_income', account_name: 'UOB', merchant_name: "PAYMENT REC'D WITH THANKS", description: '' },
  { type: 'transfer', account_name: 'UOB ONE', to_account_name: 'LIM AH SENG', merchant_name: null, description: '' }]
normalizeStatementTransfers(ai, { account: 'UOB ONE', kind: 'credit_card', me, resolve: () => null })
assert.deepEqual(ai.map(t => [t.type, t.account_name, t.to_account_name]), [['transfer', '', 'UOB ONE'], ['transfer', '', 'UOB ONE'], ['expense', 'UOB ONE', null]], 'a friend is not one of my accounts')

// ── an account's number ──
assert.deepEqual([last4('1000-1234-5678'), last4('xxxx 5678'), last4('12'), last4(null)], ['5678', '5678', '', ''])
assert.ok(namesAccount('IBG 100012345678', accounts[0]) && !namesAccount('REF 5678', accounts[0]) && !namesAccount('MAERSK LINE', acc('MAE')), 'a full number, not any four digits; whole words')

// ── two books ──
const b = (type, amount, account_name, ledger, to = null, extra = {}) => ({ type, amount, currency: 'MYR', account_name, to_account_name: to, ledger, income_category: null, ...extra })
const month = [b('income', 8000, SHOP, 'business'), b('transfer', 6000, SHOP, 'personal', 'Public Bank'), b('expense', 1500, 'Public Bank', 'personal'), b('transfer', 700, 'Public Bank', 'personal', 'UOB ONE'), b('expense', 300, 'UOB ONE', 'business'), b('expense', 20, 'UOB ONE', 'personal'), b('expense', 30, 'UOB ONE', 'personal'), b('income', 9, 'Public Bank', 'personal', null, { currency: 'USD' })]
const whose = accountBooks(accounts, month)
assert.deepEqual([whose.isBusiness(SHOP), whose.isBusiness('Public Bank'), whose.isBusiness('UOB ONE'), whose.isBusiness(''), whose.isMixed('UOB ONE'), whose.isMixed('Public Bank'), whose.hasBusiness], [true, false, false, false, true, false, true])
const w = whereItWent(month, whose.isBusiness)
assert.deepEqual(w, { toMe: 6000, business: { in: 8000, out: 300, left: 1700 }, personal: { in: 0, out: 1550, left: 4450 } }, 'the shop earned 8,000 and gave me 6,000; I got 6,000')
assert.equal(w.business.left + w.personal.left, 8000 - 300 - 1550, 'together nothing is counted twice')
assert.deepEqual(month.map(r => crossing(r, whose.isBusiness)).filter(Boolean), ['toMe'], 'paying my own card stays inside my book')
assert.equal(whereItWent([...month, b('transfer', 1000, 'Public Bank', 'personal', SHOP)], whose.isBusiness).toMe, 5000, 'what I put back')
assert.deepEqual([ofBook('all', month, whose.isBusiness).length, ofBook('personal', month, whose.isBusiness).length, ofBook('business', month, whose.isBusiness).length], [8, 6, 3])
assert.deepEqual(['personal', 'business'].map(k => ofBook(k, month, whose.isBusiness).reduce((s, r) => s + signed(r), 0)), [4450, 1700], 'the rows of a book add up to its picture')
assert.deepEqual(['personal', 'business'].map(k => ofBook(k, month, whose.isBusiness).map(asFlow).filter(r => r.amount === 6000)[0].type), ['income', 'expense'])
const told = accountBooks([{ name: 'Public Bank', ledger: 'personal' }, { name: SHOP, ledger: 'personal' }, { name: 'New Shop', ledger: 'business' }, { name: 'UOB ONE', ledger: 'both' }, { name: 'Forgotten' }, { name: 'Imported' }], [...month, b('income', 1, 'Imported', 'business')])
assert.deepEqual([told.isBusiness(SHOP), told.isBusiness('New Shop'), told.isBusiness('UOB ONE'), told.isBusiness('Forgotten'), told.isMixed('UOB ONE'), told.isBusiness('Imported')], [false, true, false, false, true, true], 'what I said beats what the rows say; one I said nothing about goes by its rows')
assert.deepEqual([accountBooks(accounts, [b('expense', 1, 'CIMB', 'personal')]).hasBusiness, billBook({ expense_category: 'advertising' }, whose.isBusiness), billBook({ expense_category: 'insurance', auto_deduct_account: SHOP }, whose.isBusiness), billBook({ expense_category: 'insurance' }, whose.isBusiness)], [false, 'business', 'business', 'personal'])
assert.deepEqual([shortNames(SHOP, 'Maybank (Personal)'), shortNames('Maybank (A)', 'Maybank (B)'), shortNames('', 'CIMB')], [['Shop Bank', 'Maybank'], ['Maybank (A)', 'Maybank (B)'], ['', 'CIMB']])
const until = [{ name: 'A', last_statement_date: '2026-08-31' }, { name: 'Card', last_statement_date: '2026-09-28' }, { name: 'Never' }, { name: 'Off', is_active: false, last_statement_date: '2026-01-31' }]
assert.deepEqual([notPrintedYet(until, '2026-08', '2026-12-26'), notPrintedYet(until, '2026-09', '2026-12-26'), notPrintedYet(until, '2026-12', '2026-12-26')], [[], ['A'], []], 'a month is only complete when the statements reach its end')
console.log('books: ok')
