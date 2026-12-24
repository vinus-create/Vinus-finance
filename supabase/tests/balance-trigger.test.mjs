// Balance-trigger regression test: runs migration 002 on a real Postgres (PGlite)
// on top of the migration-001 trigger and checks every balance scenario.
// Run (does not touch package.json):
//   npm i --no-save @electric-sql/pglite@0.3 && node supabase/tests/balance-trigger.test.mjs
import { PGlite } from '@electric-sql/pglite'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const ROOT = new URL('../migrations/', import.meta.url)
const m001 = readFileSync(new URL('001_automation_foundation.sql', ROOT), 'utf8')
const oldTrigger = m001.slice(m001.indexOf('CREATE OR REPLACE FUNCTION public.fn_apply_txn_to_balances('),
                              m001.indexOf('FOR EACH ROW EXECUTE FUNCTION public.update_account_balance();') +
                              'FOR EACH ROW EXECUTE FUNCTION public.update_account_balance();'.length)
const m002 = readFileSync(new URL('002_integrity_and_security.sql', ROOT), 'utf8')
const m003 = readFileSync(new URL('003_net_worth_history.sql', ROOT), 'utf8')

const U = '11111111-1111-1111-1111-111111111111'
const SCHEMA = `
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  CREATE SCHEMA auth; CREATE TABLE auth.users (id uuid PRIMARY KEY); INSERT INTO auth.users VALUES ('${U}');
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT NULL::uuid $$;
  CREATE TABLE accounts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, name text, account_type text,
    balance numeric DEFAULT 0, last_statement_date date, updated_at timestamptz, is_active bool DEFAULT true,
    include_in_net_worth bool DEFAULT true);
  CREATE TABLE transactions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, type text, amount numeric,
    account_name text, to_account_name text, transaction_date date);
  CREATE TABLE monthly_bills (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, auto_deduct_account text);
  CREATE TABLE user_assets (user_id uuid, estimated_value numeric);
  CREATE TABLE loans (user_id uuid, outstanding_balance numeric, is_active bool DEFAULT true);
  CREATE TABLE app_config (key text PRIMARY KEY, value text);
  CREATE TABLE api_usage (day date, tier text, count int, PRIMARY KEY (day, tier));
  CREATE FUNCTION increment_api_usage(p_tier text) RETURNS void LANGUAGE sql AS $$ SELECT 1 $$;
  -- mirror production: open "allow all" policies on the old trading tables, enum budgets
  CREATE TABLE klines (id int); ALTER TABLE klines ENABLE ROW LEVEL SECURITY;
  CREATE POLICY "allow anon write" ON klines USING (true) WITH CHECK (true);
  CREATE TYPE expense_category AS ENUM ('groceries');
  CREATE TABLE budgets (user_id uuid, expense_category expense_category NOT NULL, UNIQUE (user_id, expense_category)); ALTER TABLE budgets ENABLE ROW LEVEL SECURITY;
  INSERT INTO budgets VALUES ('${U}', 'groceries');
  CREATE FUNCTION handle_new_user() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$ BEGIN RETURN NEW; END $$;
  CREATE TABLE foo_unprotected (id int, user_id uuid);
  CREATE TABLE bar_protected (id int, user_id uuid);
  ALTER TABLE bar_protected ENABLE ROW LEVEL SECURITY;
  -- mirror production: these already have RLS (verified live: rows exist, anon reads 0)
  ALTER TABLE accounts ENABLE ROW LEVEL SECURITY; ALTER TABLE transactions ENABLE ROW LEVEL SECURITY;
  ALTER TABLE monthly_bills ENABLE ROW LEVEL SECURITY;
  ALTER TABLE user_assets ENABLE ROW LEVEL SECURITY; ALTER TABLE loans ENABLE ROW LEVEL SECURITY;
`
const accounts = `
  INSERT INTO accounts (user_id, name, account_type, balance, last_statement_date) VALUES
    ('${U}', 'Maybank',     'bank',        1000, '2026-06-30'),
    ('${U}', 'TNG eWallet', 'ewallet',       50, NULL),
    ('${U}', 'UOB ONE',     'credit_card', -500, '2026-07-18');
  INSERT INTO monthly_bills (user_id, auto_deduct_account) VALUES ('${U}', 'Maybank');
`
const bal = async (db, name) =>
  Number((await db.query(`SELECT balance FROM accounts WHERE name = $1`, [name])).rows[0].balance)
const tx = (db, type, amount, from, to, date) =>
  db.query(`INSERT INTO transactions (user_id, type, amount, account_name, to_account_name, transaction_date)
            VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [U, type, amount, from, to, date]).then(r => r.rows[0].id)

// ── BEFORE: the trigger that is live today ─────────────────────────────
{
  const db = new PGlite()
  await db.exec(SCHEMA + oldTrigger + accounts)
  await tx(db, 'expense', 100, 'Maybank', null, '2026-06-20')   // importing an OLDER statement
  const b = await bal(db, 'Maybank')
  assert.equal(b, 900)
  console.log(`BEFORE (live trigger): Maybank synced to 1000 at 06-30, then an older 06-20 row imported -> ${b}  ❌ double-counted`)
}

// ── AFTER: migration 002 applied on top ────────────────────────────────
const db = new PGlite()
await db.exec(SCHEMA + oldTrigger + accounts)
await db.exec(m002)
await db.exec(m002)   // idempotent: running it twice must not fail

const juneRow = await tx(db, 'expense', 100, 'Maybank', null, '2026-06-20')
assert.equal(await bal(db, 'Maybank'), 1000, 'a) older-statement row is already inside the synced balance')
const julyRow = await tx(db, 'expense', 50, 'Maybank', null, '2026-07-05')
assert.equal(await bal(db, 'Maybank'), 950, 'b) activity after the statement applies')
await db.query(`UPDATE transactions SET amount = 80 WHERE id = $1`, [julyRow])
assert.equal(await bal(db, 'Maybank'), 920, 'c) edit re-applies the difference')
await db.query(`DELETE FROM transactions WHERE id = $1`, [juneRow])
assert.equal(await bal(db, 'Maybank'), 920, 'd) deleting a pre-statement row does not move the statement balance')
await tx(db, 'transfer', 200, 'Maybank', 'TNG eWallet', '2026-06-25')
assert.equal(await bal(db, 'Maybank'), 920, 'e) transfer: anchored source leg skipped')
assert.equal(await bal(db, 'TNG eWallet'), 250, 'e) transfer: un-anchored destination leg applied')
await tx(db, 'transfer', 30, 'Maybank', 'TNG eWallet', '2026-07-10')
assert.equal(await bal(db, 'Maybank'), 890); assert.equal(await bal(db, 'TNG eWallet'), 280, 'f) both legs after anchors')
await tx(db, 'transfer', 400, '', 'UOB ONE', '2026-07-20')
assert.equal(await bal(db, 'UOB ONE'), -100, 'g) card payment (unknown source) reduces the debt')
await tx(db, 'transfer', 999, '', 'UOB ONE', '2026-07-08')
assert.equal(await bal(db, 'UOB ONE'), -100, 'h) card payment inside the synced statement is not re-applied')

// /tidy "my own money": a row becomes a one-sided transfer and the balance must not move (lib/utils/tidy.ts)
const spent = await tx(db, 'expense', 70, 'Maybank', null, '2026-07-12'), got = await tx(db, 'income', 45, 'Maybank', null, '2026-07-12')
assert.equal(await bal(db, 'Maybank'), 865)
await db.query(`UPDATE transactions SET type = 'transfer', account_name = 'Maybank', to_account_name = NULL WHERE id = $1`, [spent])
await db.query(`UPDATE transactions SET type = 'transfer', account_name = '', to_account_name = 'Maybank' WHERE id = $1`, [got])
assert.equal(await bal(db, 'Maybank'), 865, 'h2) marking rows as own money leaves the balance alone')
await db.query(`DELETE FROM transactions WHERE id = ANY($1)`, [[spent, got]])
assert.equal(await bal(db, 'Maybank'), 890, 'h2) and deleting them still reverses exactly')

const acctId = (await db.query(`SELECT id FROM accounts WHERE name = 'Maybank'`)).rows[0].id
await db.query(`SELECT rename_account($1, $2)`, [acctId, '  Maybank Personal  '])
assert.equal(await bal(db, 'Maybank Personal'), 890, 'i) rename moves no money')
const left = (await db.query(`SELECT count(*)::int n FROM transactions WHERE account_name = 'Maybank' OR to_account_name = 'Maybank'`)).rows[0].n
assert.equal(left, 0, 'i) every transaction follows the rename')
const bill = (await db.query(`SELECT auto_deduct_account FROM monthly_bills`)).rows[0].auto_deduct_account
assert.equal(bill, 'Maybank Personal', 'i) bill auto-deduct follows the rename')
await tx(db, 'expense', 10, 'Maybank Personal', null, '2026-08-01')
assert.equal(await bal(db, 'Maybank Personal'), 880, 'j) the skip flag does not leak past the rename')
await assert.rejects(db.query(`SELECT rename_account($1, $2)`, [acctId, 'tng ewallet']), /已经有/, 'k) duplicate name refused')

const rls = Object.fromEntries((await db.query(
  `SELECT relname, relrowsecurity FROM pg_class WHERE relname IN ('foo_unprotected','bar_protected','app_config')`)).rows
  .map(r => [r.relname, r.relrowsecurity]))
assert.deepEqual(rls, { foo_unprotected: true, bar_protected: true, app_config: true }, 'l/m) RLS on')
const pol = (await db.query(`SELECT tablename FROM pg_policies WHERE policyname LIKE 'own_rows_%' ORDER BY 1`)).rows.map(r => r.tablename)
assert.deepEqual(pol, ['foo_unprotected'], 'l) owner policy only added where RLS was off (not to already-protected tables)')


const q1 = async (sql) => Object.values((await db.query(sql)).rows[0])[0]
assert.equal(await q1(`SELECT count(*)::int FROM pg_policies WHERE tablename = 'klines'`), 0, 'n) open trading-table policies dropped')
for (const fn of ['increment_api_usage(text)', 'handle_new_user()'])
  for (const role of ['anon', 'authenticated'])
    assert.equal(await q1(`SELECT has_function_privilege('${role}', '${fn}', 'EXECUTE')`), false, `o) ${role} cannot call ${fn}`)
assert.equal(await q1(`SELECT count(*)::int FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proconfig IS NULL`), 0, 'p) every function has a fixed search_path')

await db.exec(m003); await db.exec(m003)
await db.query(`INSERT INTO budgets VALUES ($1, 'my_custom_category')`, [U])
assert.equal(await q1(`SELECT count(*)::int FROM budgets`), 2, 'q) a budget can use a custom category')
await db.query(`SELECT snapshot_net_worth()`); await db.query(`SELECT snapshot_net_worth()`)
const snap = (await db.query(`SELECT assets, debts FROM net_worth_snapshots`)).rows
assert.deepEqual(snap.map(r => [Number(r.assets), Number(r.debts)]), [[880 + 280, 100]], 'r) one snapshot a day: assets and debts apart')
await db.query(`INSERT INTO loans VALUES ($1, 400000, true)`, [U]); await db.query(`SELECT snapshot_net_worth()`)
assert.equal(await q1(`SELECT debts::int FROM net_worth_snapshots`), 100, 'r2) a mortgage without its house stays out')
await db.query(`INSERT INTO user_assets VALUES ($1, 600000)`, [U]); await db.query(`SELECT snapshot_net_worth()`)
assert.deepEqual((await db.query(`SELECT assets::int a, debts::int d FROM net_worth_snapshots`)).rows, [{ a: 601160, d: 400100 }], 'r3) house and mortgage are both counted')
assert.equal(await q1(`SELECT has_function_privilege('authenticated', 'snapshot_net_worth()', 'EXECUTE')`), false, 's) users cannot trigger snapshots')

console.log('AFTER  (migrations 002 + 003): all checks passed — balances, transfers, card payments, rename, access rules, snapshots, idempotent')
