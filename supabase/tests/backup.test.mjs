// node supabase/tests/backup.test.mjs — the restore check must notice damage, and --restore must fill an empty project
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { freshDb } from '../fresh-db.mjs'
import { check } from '../../scripts/backup.mjs'

const A = '11111111-1111-4111-8111-111111111111', id = n => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, '0')}`
const db = await freshDb()
await db.exec(`INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES ('${A}', 'a@x.test', '{"full_name":"A"}');
  INSERT INTO accounts (id, user_id, name, balance, last_statement_date) VALUES ('${id(1)}', '${A}', 'Maybank', 1000, '2026-06-30');
  INSERT INTO tax_reliefs (id, user_id, assessment_year, category) VALUES ('${id(2)}', '${A}', 2026, 'lifestyle');
  INSERT INTO transactions (id, user_id, type, amount, expense_category, account_name, transaction_date, tax_relief_id, description) VALUES
    ('${id(3)}', '${A}', 'expense', 12.5, 'custom_pets', 'Maybank', '2026-07-02', '${id(2)}', 'cat food "cheap" $1 猫粮'),
    ('${id(4)}', '${A}', 'expense', 1, 'restaurant', 'Maybank', '2026-07-03', NULL, NULL);
  UPDATE transactions SET amount = 2 WHERE id = '${id(4)}';
  INSERT INTO app_config (key, value) VALUES ('ai_model_hq', 'x')`)
const { rows } = await db.query(`SELECT c.relname t, (SELECT array_agg(a.attname::text) FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey) WHERE i.indrelid = c.oid AND i.indisprimary) pk,
  (SELECT coalesce(array_agg(DISTINCT f.confrelid::regclass::text), '{}') FROM pg_constraint f WHERE f.conrelid = c.oid AND f.contype = 'f' AND f.confrelid <> c.oid AND f.confrelid::regclass::text NOT LIKE 'auth.%') refs
  FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'`)
const make = async () => {
  const data = {}
  for (const { t } of rows) data[t] = JSON.parse((await db.query(`SELECT coalesce(json_agg(x), '[]')::text j FROM public."${t}" x`)).rows[0].j)
  return { made: 'test', tables: Object.fromEntries(rows.map(r => [r.t, { pk: r.pk, refs: r.refs }])), data, users: [{ id: A, email: 'a@x.test', user_metadata: { full_name: 'A' }, app_metadata: {} }] }
}

const good = await make()
assert.equal(Number(good.data.accounts[0].balance), 985.5, 'the balance moved with the transactions')
assert.equal(good.data.transaction_history.length, 1)
assert.ok(await check(good) >= 25, 'a good copy passes, balances and history included')

const column = await make(); column.data.transactions[0].new_column = 1
await assert.rejects(check(column), /transactions: .*new_column/, 'a column the repo does not know')
const table = await make(); table.tables.surprise = { pk: ['id'], refs: [] }; table.data.surprise = [{ id: 1 }]
await assert.rejects(check(table), /surprise/, 'a table the repo does not know')
const orphan = await make(); orphan.data.tax_reliefs = []
await assert.rejects(check(orphan), /transactions: .*foreign key/, 'rows that belong together must both be there')

// ── the real --restore, against a local stand-in for an empty Supabase project ──
const dir = mkdtempSync(join(tmpdir(), 'vf-restore-')), file = join(dir, 'copy.json.gz')
writeFileSync(file, gzipSync(JSON.stringify(good)))
const PORT = '54399', path = p => fileURLToPath(new URL(p, import.meta.url))
const server = spawn(process.execPath, [path('../../scripts/local-test.mjs'), '--db-only', '--empty'], { env: { ...process.env, LOCAL_DB_PORT: PORT } })
try {
  await new Promise((ok, no) => { server.stdout.once('data', ok); server.once('exit', () => no(new Error('the local server did not start'))) })
  const run = () => spawnSync(process.execPath, [path('../../scripts/backup.mjs'), '--restore', file], { encoding: 'utf8', env: { ...process.env, NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${PORT}`, SUPABASE_SERVICE_ROLE_KEY: 'local-service-role' } })
  const first = run()
  assert.match(first.stdout, /restored into .* and compared/, first.stdout + first.stderr)
  const again = run()
  assert.match(again.stdout, /FAILED that project already has users/, 'never on top of existing data')
  assert.equal(again.status, 1)
} finally { server.kill(); rmSync(dir, { recursive: true }) }
console.log('backup: all checks passed')
