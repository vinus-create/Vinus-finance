// node supabase/tests/protect.test.mjs — the whole database from this repo's SQL, then: who may do what, and what history keeps
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { freshDb, as, MIGRATIONS } from '../fresh-db.mjs'

const db = await freshDb()
for (const m of MIGRATIONS.filter(m => m > '002')) await db.exec(readFileSync(new URL(`../migrations/${m}`, import.meta.url), 'utf8'))   // a second run changes nothing
const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222'
await db.exec(`INSERT INTO auth.users (id, email) VALUES ('${A}', 'a@x.test'), ('${B}', 'b@x.test')`)
const one = async q => (await db.query(q)).rows[0]
assert.equal((await one('SELECT count(*)::int n FROM profiles')).n, 2, 'a new login gets a profile')

// every table is locked, and nobody without a login reads anything
const open = (await db.query(`SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND NOT relrowsecurity`)).rows
assert.deepEqual(open, [], 'row level security is on everywhere')

// ── profile guard ──
await as(db, 'service_role', null, `UPDATE profiles SET telegram_id = 4242 WHERE id = '${A}'`)
await assert.rejects(as(db, 'authenticated', B, `UPDATE profiles SET telegram_id = 4242 WHERE id = '${B}'`), /only be set by the server/, 'B cannot take the Telegram of A')
await assert.rejects(as(db, 'service_role', null, `UPDATE profiles SET telegram_id = 4242 WHERE id = '${B}'`), /uq_profiles_telegram/, 'not even by mistake on the server')
await as(db, 'service_role', null, `UPDATE profiles SET is_suspended = true WHERE id = '${B}'`)
await assert.rejects(as(db, 'authenticated', B, `UPDATE profiles SET is_suspended = false WHERE id = '${B}'`), /only be set by the server/, 'a suspension stays')
assert.equal((await as(db, 'authenticated', B, `DELETE FROM profiles RETURNING id`)).length, 0, 'and cannot be dodged by deleting the profile')
assert.equal((await as(db, 'authenticated', B, `UPDATE profiles SET full_name = 'Bee', phone_number = '012' WHERE id = '${B}' RETURNING full_name`))[0].full_name, 'Bee', 'normal edits work')
assert.equal((await as(db, 'authenticated', A, `UPDATE profiles SET telegram_id = NULL WHERE id = '${A}' RETURNING telegram_id`))[0].telegram_id, null, 'unlinking works')

// ── twin accounts ──
await as(db, 'authenticated', A, `INSERT INTO accounts (user_id, name) VALUES ('${A}', 'Maybank')`)
await assert.rejects(as(db, 'authenticated', A, `INSERT INTO accounts (user_id, name) VALUES ('${A}', 'MAYBANK')`), /uq_accounts_active_name/)
await as(db, 'authenticated', A, `INSERT INTO accounts (user_id, name, is_active) VALUES ('${A}', 'Maybank', false), ('${A}', 'Maybank', false)`)
await as(db, 'authenticated', B, `INSERT INTO accounts (user_id, name) VALUES ('${B}', 'Maybank')`)

// ── history ──
const txn = (await as(db, 'authenticated', A, `INSERT INTO transactions (user_id, type, amount, expense_category, account_name) VALUES ('${A}', 'expense', 10, 'restaurant', 'Maybank') RETURNING id`))[0].id
const hist = () => as(db, 'authenticated', A, `SELECT action, before->>'amount' amount FROM transaction_history ORDER BY id`)
await as(db, 'authenticated', A, `UPDATE transactions SET receipt_url = 'x' WHERE id = '${txn}'`)
assert.deepEqual(await hist(), [], 'a new photo is not a change')
await as(db, 'authenticated', A, `SELECT rename_account((SELECT id FROM accounts WHERE is_active AND user_id = '${A}'), 'Maybank 2')`)
assert.deepEqual(await hist(), [], 'renaming the account is not a change')
await as(db, 'authenticated', A, `UPDATE transactions SET amount = 12 WHERE id = '${txn}'`)
await as(db, 'authenticated', A, `DELETE FROM transactions WHERE id = '${txn}'`)
assert.deepEqual((await hist()).map(h => [h.action, Number(h.amount)]), [['edit', 10], ['delete', 12]], 'the old amount, then the row that was deleted')
assert.equal((await as(db, 'authenticated', B, 'SELECT * FROM transaction_history')).length, 0, 'B cannot see it')
await assert.rejects(as(db, 'authenticated', A, `INSERT INTO transaction_history (user_id, transaction_id, action, before) VALUES ('${A}', '${txn}', 'edit', '{}')`), /row-level security/, 'nobody writes history by hand')
assert.equal((await as(db, 'authenticated', A, 'DELETE FROM transaction_history RETURNING id')).length, 0, 'or removes it')

// ── removing a login removes everything, history included ──
await as(db, 'authenticated', A, `INSERT INTO transactions (user_id, type, amount, expense_category) VALUES ('${A}', 'expense', 5, 'restaurant')`)
await db.exec(`DELETE FROM auth.users WHERE id = '${A}'`)
assert.deepEqual(await one(`SELECT (SELECT count(*) FROM transactions)::int t, (SELECT count(*) FROM transaction_history)::int h, (SELECT count(*) FROM accounts WHERE user_id = '${A}')::int a`), { t: 0, h: 0, a: 0 })
console.log('protect: all checks passed')
