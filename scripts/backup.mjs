// Daily backup of the live database, proven by restoring it.
//   node scripts/backup.mjs                    copy + restore check (Windows task "Vinus Finance Backup", 05:30)
//   node scripts/backup.mjs --check <file>     only the restore check
//   node scripts/backup.mjs --restore <file>   put it into the EMPTY Supabase project named in .env.restore
//
// 1. Every table, the login list and the receipt photos go to ../vinus-finance-backups/auto/
// 2. A database is built in memory from this repo's SQL, the copy is loaded into it and every row is
//    compared. A table or column that is missing in the repo fails here, not on the day it is needed.
// 3. The time goes to app_config.backup_last_ok; /api/cron/reminders warns on Telegram when it gets old.
//
// On the bad day: new Supabase project → SQL Editor: schema.sql, then migrations 002 onwards → its URL and
// service key in .env.restore → --restore. The photos are in auto/receipts. Passwords are not in Supabase's
// API, so each user sets a new one (Dashboard → Authentication → send password recovery).
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const DIR = process.env.BACKUP_DIR || join(ROOT, '..', 'vinus-finance-backups', 'auto')
// leftovers of an old trading experiment: copied, but no code uses them, so they are not restored
const OLD = new Set(['bot_trades', 'klines', 'market_data', 'option_quotes', 'positions', 'signals', 'technicals'])
const KEEP_DAYS = 60   // after that only the first copy of each month stays

const args = process.argv.slice(2)
const env = { ...process.env }
if (!process.env.NEXT_PUBLIC_SUPABASE_URL) {   // the test sets it itself
  const file = join(ROOT, args[0] === '--restore' ? '.env.restore' : '.env.local')
  for (const l of readFileSync(file, 'utf8').split(/\r?\n/)) { const m = /^([A-Z_]+)=(.*)$/.exec(l); if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '') }
}
const URL_ = env.NEXT_PUBLIC_SUPABASE_URL, KEY = env.SUPABASE_SERVICE_ROLE_KEY

async function api(path, init = {}) {
  const res = await fetch(URL_ + path, { ...init, headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, ...(init.body && { 'Content-Type': 'application/json' }), ...init.headers }, signal: AbortSignal.timeout(30_000) })
  if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path.split('?')[0]} → ${res.status} ${(await res.text()).slice(0, 200)}`)
  return res
}

/** Every table with its key and which tables it points at, as the API describes itself. New tables come along by themselves. */
async function describe() {
  const { definitions = {} } = await (await api('/rest/v1/')).json()
  return Object.fromEntries(Object.entries(definitions).map(([t, d]) => {
    const cols = Object.entries(d.properties)
    return [t, { pk: cols.filter(([, p]) => /<pk\/>/.test(p.description ?? '')).map(([c]) => c), refs: [...new Set(cols.map(([, p]) => /<fk table='(\w+)'/.exec(p.description ?? '')?.[1]).filter(r => r && r !== t))] }]
  }))
}

async function readTable(t, { pk }) {
  const rows = []
  for (let total = 1; rows.length < total;) {
    const res = await api(`/rest/v1/${t}?select=*${pk.length ? `&order=${pk.join(',')}` : ''}&offset=${rows.length}&limit=1000`, { headers: { Prefer: 'count=exact' } })
    const part = await res.json()
    total = Number(res.headers.get('content-range')?.split('/')[1])
    rows.push(...part)
    if (!part.length && rows.length < total) throw new Error(`${t}: got ${rows.length} of ${total} rows`)
  }
  return rows
}

async function copyPhotos(users) {
  const buckets = await (await api('/storage/v1/bucket')).json()
  if (!buckets.some(b => b.id === 'receipts')) return 0
  let n = 0
  for (const u of users) {
    mkdirSync(join(DIR, 'receipts', u.id), { recursive: true })
    for (let offset = 0, part = [1]; part.length; offset += part.length) {
      part = await (await api('/storage/v1/object/list/receipts', { method: 'POST', body: JSON.stringify({ prefix: u.id, limit: 100, offset }) })).json()
      for (const f of part) {
        n++
        const to = join(DIR, 'receipts', u.id, f.name)
        if (existsSync(to) && readFileSync(to).length === f.metadata?.size) continue
        writeFileSync(to, Buffer.from(await (await api(`/storage/v1/object/receipts/${u.id}/${encodeURIComponent(f.name)}`)).arrayBuffer()))
      }
    }
  }
  return n
}

/** Tables in an order where whatever a row points at is already there. */
export function inOrder(tables) {
  const done = []
  const add = (t, path = []) => { if (done.includes(t) || path.includes(t) || !tables[t]) return; tables[t].refs.forEach(r => add(r, [...path, t])); done.push(t) }
  Object.keys(tables).sort().forEach(t => add(t))
  return done
}

/** Accounts go in twice: inserting transactions moves the balances, so the saved balances are written once more at the end. */
async function load(backup, putUser, putRows) {
  for (const u of backup.users) await putUser(u)
  const order = inOrder(backup.tables).filter(t => !OLD.has(t))
  for (const t of [...order, 'accounts']) if (backup.data[t]?.length) await putRows(t, backup.data[t], backup.tables[t].pk)
  return order
}

const plain = rows => rows.map(({ updated_at, ...r }) => JSON.stringify(Object.fromEntries(Object.entries(r).sort()))).sort()   // restoring touches updated_at

export async function check(backup) {
  const { freshDb } = await import('../supabase/fresh-db.mjs')
  const db = await freshDb()
  const order = await load(backup,
    u => db.query('INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES ($1, $2, $3)', [u.id, u.email, u.user_metadata ?? {}]),
    async (t, rows, pk) => {
      const cols = Object.keys(rows[0]).map(c => `"${c}"`)
      await db.query(`INSERT INTO public."${t}" (${cols}) SELECT ${cols} FROM json_populate_recordset(null::public."${t}", $1)
        ON CONFLICT (${pk.map(c => `"${c}"`)}) DO UPDATE SET ${cols.map(c => `${c} = EXCLUDED.${c}`)}`, [JSON.stringify(rows)]).catch(e => { throw new Error(`${t}: ${e.message}`) })
    })
  for (const t of order) {
    const back = (await db.query(`SELECT coalesce(json_agg(x), '[]')::text j FROM public."${t}" x`)).rows[0].j
    const a = plain(backup.data[t]), b = plain(JSON.parse(back))
    // columns the repo already has and production does not yet (a migration still to run) come back as extra keys
    const known = new Set(Object.keys(backup.data[t][0] ?? {}))
    const same = a.length === b.length && (a.join('\n') === b.join('\n') || a.join('\n') === plain(JSON.parse(back).map(r => Object.fromEntries(Object.entries(r).filter(([k]) => known.has(k))))).join('\n'))
    if (!same) throw new Error(`${t}: the restored rows differ (${a.length} saved, ${b.length} restored)`)
  }
  await db.close()
  return order.length
}

async function restore(backup) {
  if ((await readTable('profiles', { pk: ['id'] })).length) throw new Error('that project already has users; restore only into an empty one')
  await load(backup,
    u => api('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ id: u.id, email: u.email, email_confirm: true, user_metadata: u.user_metadata ?? {}, app_metadata: u.app_metadata ?? {} }) }),
    async (t, rows, pk) => { for (let i = 0; i < rows.length; i += 500) await api(`/rest/v1/${t}?on_conflict=${pk.join(',')}`, { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(rows.slice(i, i + 500)) }) })
  for (const [t, d] of Object.entries(backup.tables)) if (!OLD.has(t) && backup.data[t].length) {
    const [a, b] = [plain(backup.data[t]), plain(await readTable(t, d))]
    if (a.join('\n') !== b.join('\n')) throw new Error(`${t}: the restored rows differ`)
  }
}

const open = file => JSON.parse(gunzipSync(readFileSync(file)))

async function backUp() {
  mkdirSync(DIR, { recursive: true })
  const tables = await describe()
  if (!tables.transactions) throw new Error('the database did not describe its tables')
  const data = {}
  for (const t of Object.keys(tables)) data[t] = await readTable(t, tables[t])
  const { users } = await (await api('/auth/v1/admin/users?page=1&per_page=1000')).json()
  const saved = { made: new Date().toISOString(), tables, data, users: users.map(({ id, email, created_at, user_metadata, app_metadata }) => ({ id, email, created_at, user_metadata, app_metadata })) }

  const file = join(DIR, `${new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 16).replace(/[T:]/g, '-')}.json.gz`)   // named in Malaysia time
  writeFileSync(`${file}.part`, gzipSync(JSON.stringify(saved)))
  const compared = await check(open(`${file}.part`))   // what is on the disk, not what is in memory
  renameSync(`${file}.part`, file)
  const photos = await copyPhotos(users)

  const rows = Object.values(data).reduce((s, r) => s + r.length, 0)
  await api('/rest/v1/app_config?on_conflict=key', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify([{ key: 'backup_last_ok', value: saved.made, updated_at: saved.made }]) })

  const old = new Date(Date.now() - KEEP_DAYS * 864e5).toISOString().slice(0, 10), months = new Set()
  for (const f of readdirSync(DIR).filter(f => /^\d{4}-\d\d-\d\d-\d\d-\d\d\.json\.gz$/.test(f)).sort()) {
    const first = !months.has(f.slice(0, 7)); months.add(f.slice(0, 7))
    if (!first && f.slice(0, 10) < old) unlinkSync(join(DIR, f))
  }
  return `${file}: ${rows} rows in ${Object.keys(tables).length} tables, ${photos} photos; restored and compared ${compared} tables, all the same`
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const log = m => { console.log(m); if (!args.length) writeFileSync(join(DIR, 'last-run.txt'), `${new Date().toISOString()} ${m}\n`) }
  try {
    if (args[0] === '--check') console.log(`restored and compared ${await check(open(args[1]))} tables, all the same`)
    else if (args[0] === '--restore') { await restore(open(args[1])); console.log(`restored into ${URL_} and compared`) }
    else log(await backUp().catch(async () => { await new Promise(r => setTimeout(r, 60_000)); return backUp() }))   // once more: a row may have been written in the middle
  } catch (e) {
    log(`FAILED ${e.message}`)
    process.exitCode = 1
  }
}
