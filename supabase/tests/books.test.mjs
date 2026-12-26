// node supabase/tests/books.test.mjs — migration 006 fills accounts.ledger the way the app was already reading it, once
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import '../../scripts/ts-imports.mjs'
import { freshDb } from '../fresh-db.mjs'
const { accountBooks } = await import('../../lib/utils/books.ts')

const U = '11111111-1111-4111-8111-111111111111', V = '22222222-2222-4222-8222-222222222222'
const db = await freshDb({ skip: ['006'] })
await db.exec(`INSERT INTO auth.users (id, email) VALUES ('${U}', 'a@x'), ('${V}', 'b@x'); INSERT INTO profiles (id, full_name) VALUES ('${U}', 'A'), ('${V}', 'B') ON CONFLICT DO NOTHING;`)
const share = { 'Shop (X)': [9, 1], Card: [4, 6], Mine: [1, 19], Empty: [0, 0], Mostly: [6, 4] }   // business rows, personal rows
for (const [name, [b, p]] of Object.entries(share)) {
  await db.exec(`INSERT INTO accounts (user_id, name, account_type, balance) VALUES ('${U}', '${name}', 'bank', 0);`)
  for (const [ledger, n] of [['business', b], ['personal', p]]) if (n) await db.exec(`INSERT INTO transactions (user_id, type, expense_category, amount, account_name, ledger, transaction_date, merchant_name) SELECT '${U}', 'expense', 'other_expense', g, '${name}', '${ledger}', '2026-05-01', 'x' || g FROM generate_series(1, ${n}) g;`)
}
await db.exec(`INSERT INTO transactions (user_id, type, amount, account_name, to_account_name, ledger, transaction_date) VALUES ('${U}', 'transfer', 5, 'Empty', 'Mine', 'business', '2026-05-01');
  INSERT INTO accounts (user_id, name, account_type, balance) VALUES ('${V}', 'Shop (X)', 'bank', 0);`)
const rows = (await db.query(`SELECT type, ledger, account_name FROM transactions WHERE user_id = '${U}'`)).rows
const names = Object.keys(share), before = accountBooks(names.map(name => ({ name })), rows)
const sql = readFileSync(new URL('../migrations/006_two_books.sql', import.meta.url), 'utf8')
await db.exec(sql)
const read = async () => Object.fromEntries((await db.query(`SELECT name, ledger FROM accounts WHERE user_id = '${U}'`)).rows.map(r => [r.name, r.ledger]))
const now = await read(), after = accountBooks(names.map(name => ({ name, ledger: now[name] })), rows)
assert.deepEqual(now, { 'Shop (X)': 'business', Card: 'both', Mine: 'personal', Empty: 'personal', Mostly: 'business' })
for (const n of names) assert.deepEqual([after.isBusiness(n), after.isMixed(n)], [before.isBusiness(n), before.isMixed(n)], `${n}: running the update changes nothing on the screen`)
assert.equal((await db.query(`SELECT ledger FROM accounts WHERE user_id = '${V}'`)).rows[0].ledger, 'personal', 'another user with an account of that name')
await db.exec(`UPDATE accounts SET ledger = 'personal' WHERE name = 'Card'`)
await db.exec(sql)
assert.equal((await read()).Card, 'personal', 'running it again does not undo what the owner chose')
await assert.rejects(db.exec(`UPDATE accounts SET ledger = 'other'`))
console.log('books in the database: all checks passed')
