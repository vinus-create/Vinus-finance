// The whole app on this PC with FAKE data:  node scripts/local-test.mjs  → http://localhost:3100
// Sign in: demo@localhost.test / demo-local-only
//
// Real Postgres (PGlite, in memory) with this repo's schema, triggers and RLS,
// behind the small part of Supabase's REST/auth API the app uses. Listens on
// 127.0.0.1 only; nothing here can reach the production database.
// ponytail: enough PostgREST for this app's queries; use `supabase start` if Docker ever gets installed
import http from 'node:http'
import { spawn } from 'node:child_process'
import { freshDb } from '../supabase/fresh-db.mjs'

const DB_PORT = Number(process.env.LOCAL_DB_PORT ?? 54321), APP_PORT = 3100
const USER = { id: '11111111-1111-4111-8111-111111111111', email: 'demo@localhost.test', password: 'demo-local-only' }
const SERVICE = 'local-service-role', ANON = 'local-anon'

const db = await freshDb({ skip: process.argv.filter(a => a.startsWith('--without-')).map(a => a.slice(10)) })   // e.g. --without-005

// ── fake data, dated relative to today ──
const day = n => new Date(Date.now() + n * 864e5).toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' })
const q = v => v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`
const put = (table, rows) => db.exec(rows.map(r => `INSERT INTO ${table} (user_id, ${Object.keys(r).join(', ')}) VALUES (${q(USER.id)}, ${Object.values(r).map(q).join(', ')});`).join('\n'))
await db.exec(`INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES (${q(USER.id)}, ${q(USER.email)}, '{"full_name":"Tan Ah Kow"}');
  INSERT INTO profiles (id, full_name) VALUES (${q(USER.id)}, 'Tan Ah Kow') ON CONFLICT DO NOTHING;
  UPDATE profiles SET onboarding_done = true, full_name = 'Tan Ah Kow', telegram_id = 4242;`)
const tx = (d, type, amount, cat, merchant, account, ledger = 'personal', to = null) => ({
  type, amount, merchant_name: merchant, description: merchant, account_name: account, to_account_name: to, ledger, transaction_date: day(d),
  expense_category: type === 'expense' ? cat : null, income_category: type === 'income' ? cat : null })
const rows = []
for (let m = 3; m < 12; m++) {
  const d = -30 * m
  rows.push(tx(d, 'income', 4500, 'salary', 'KILANG ABC SDN BHD', 'Bank A'), tx(d - 2, 'expense', 900, 'rent_mortgage', 'Landlord', 'Bank A'),
    tx(d - 3, 'expense', 420 + m * 13, 'restaurant', 'Kopitiam', 'E-Wallet'), tx(d - 4, 'expense', 260, 'grocery', 'Lotus', 'Card One'),
    tx(d - 5, 'income', 9000 + m * 300, 'marketplace_payout', 'MARKETPLACE PAYOUT', 'Shop Bank (AH KOW TRADING)', 'business'),
    tx(d - 6, 'expense', 5200, 'other_expense', m % 2 ? 'ACMEPARTS SDN. BHD.' : 'Vcm ACMEPARTS SDN. BHD.', 'Shop Bank (AH KOW TRADING)', 'business'))
}
rows.push(tx(-95, 'expense', 3000, 'other_expense', 'Director withdrawal TAN AH KOW', 'Shop Bank (AH KOW TRADING)', 'business'),
  tx(-96, 'income', 1500, 'other_income', "PAYMENT REC'D WITH THANKS", 'Card One'), tx(-97, 'expense', 350, 'other_expense', 'Facebook Ads', 'Shop Bank (AH KOW TRADING)', 'business'),
  tx(-98, 'expense', 88, 'other_expense', 'VC', 'E-Wallet'), tx(-99, 'expense', 45, 'custom_cat_food', 'Pet shop', 'E-Wallet'))
await put('transactions', rows)
await put('custom_categories', [{ slug: 'custom_cat_food', label: '猫粮', icon: '🐱' }])
await put('accounts', [
  { name: 'Bank A', account_type: 'bank', balance: 3100, institution: 'Bank A' }, { name: 'E-Wallet', account_type: 'ewallet', balance: 640 },
  { name: 'Shop Bank (AH KOW TRADING)', account_type: 'bank', balance: 15200, institution: 'Shop Bank' }, { name: 'Unit Trust', account_type: 'investment', balance: 8800 },
  { name: 'Card One', account_type: 'credit_card', balance: -2210.4, due_day: 26 }, { name: 'Cash', account_type: 'cash', balance: 0 },
  { name: 'Maybank Savings', account_type: 'bank', balance: 520 }, { name: 'KWSP EPF', account_type: 'investment', balance: 42000, include_in_net_worth: false }])
await db.exec(`UPDATE accounts SET last_statement_date = ${q(day(-90))}, updated_at = ${q(day(-90))}`)
await put('reminders', [
  { title: 'TNB', amount: 130, due_date: day(-10), frequency: 'monthly' }, { title: 'Card One 信用卡还款', amount: 719, due_date: day(2), frequency: 'monthly' },
  { title: '车贷', amount: 1038, due_date: day(5), frequency: 'monthly' }, { title: '房贷', amount: 1618, due_date: day(11), frequency: 'monthly' },
  { title: 'Phone', amount: 50, due_date: day(-1), frequency: 'monthly' }, { title: 'Road tax', amount: 90, due_date: day(20), frequency: 'once' }])
await put('monthly_bills', [{ name: 'TNB', amount: 130, due_day: 14 }, { name: 'Water (every 3 months)', amount: 90, due_day: 3, frequency_months: 3 }])
await put('loans', [
  { name: '房贷', lender_name: 'Maybank', loan_type: 'home_loan', principal_amount: 400000, outstanding_balance: 354000, interest_rate: 4.05, monthly_payment: 1618, tenure_months: 420, remaining_months: 400, start_date: day(-600), next_payment_date: day(-140), interest_method: 'reducing_balance' },
  { name: '车贷', lender_name: 'Public Bank', loan_type: 'car_loan', principal_amount: 90000, outstanding_balance: 84000, interest_rate: 2.3, monthly_payment: 1038, tenure_months: 108, remaining_months: 98, start_date: day(-300), next_payment_date: day(5), interest_method: 'flat_rate' }])
await put('stock_holdings', [
  { ticker: '1155.KL', company_name: 'Bank shares', asset_type: 'stock', shares: 1000, avg_cost_price: 9.5, currency: 'MYR' }, { ticker: 'BTC-USD', company_name: 'Bitcoin', asset_type: 'crypto', shares: 0.01, avg_cost_price: 60000, currency: 'USD' }])
await put('savings_goals', [{ name: '旅行', emoji: '✈️', color: '#10b981', target_amount: 5000, current_amount: 1800 }])
await put('budgets', [{ period_year: Number(day(-93).slice(0, 4)), period_month: Number(day(-93).slice(5, 7)), expense_category: 'restaurant', budget_amount: 500 }])

// what HQ sends once a month (shopee-ai-chat/finance_push.py): two months without a statement yet, one payout that never arrived, one loan
const sent = {}
for (let m = 1; m < 12; m++) {
  const d = day(-30 * m - 5)
  sent[d.slice(0, 7)] ??= { at: d, goods: 5200, payouts: [], shops: [
    { name: 'Shopee', currency: 'MYR', rate: 1, sales: 12000 - m * 150, fees: -3100, shipping: -150, ads: -900, other: 120, ...(m === 5 && { loan: 2000 }) },
    { name: 'Shopee SG', currency: 'SGD', rate: 3.2, sales: 900, fees: -120, shipping: -190, ads: -40, other: 100 },
    { name: 'TikTok', currency: 'MYR', rate: 1, sales: 2900, fees: -800, shipping: -160, ads: -420, other: 10 }, { name: 'Lazada', currency: 'MYR', rate: 1, sales: 1100, fees: -310, shipping: -35, ads: -100, other: 0 }] }
  sent[d.slice(0, 7)].payouts.push([d, 'Shopee', 9000 + m * 300], ...(m === 4 ? [[d, 'Lazada', 412.09]] : []))
}
await db.exec(`INSERT INTO app_config (key, value) VALUES (${q('shop_months:' + USER.id)}, ${q(JSON.stringify(sent))})`)

if (process.argv.includes('--empty')) await db.exec('TRUNCATE auth.users CASCADE; DELETE FROM app_config')   // a new project, for the restore test

// ── REST: query string → SQL ──
const id = s => `"${s.replace(/"/g, '')}"`
const OPS = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' }
function cond(col, expr) {
  if (expr.startsWith('not.')) return `NOT (${cond(col, expr.slice(4))})`
  const op = expr.slice(0, expr.indexOf('.')), val = expr.slice(expr.indexOf('.') + 1)
  if (OPS[op]) return `${id(col)} ${OPS[op]} ${q(val)}`
  if (op === 'is') return `${id(col)} IS ${/^(null|true|false)$/.test(val) ? val : 'NULL'}`
  if (op === 'like' || op === 'ilike') return `${id(col)} ${op} ${q(val.replace(/\*/g, '%'))}`
  if (op === 'in') return `${id(col)}::text IN (${(val.slice(1, -1).match(/"(?:[^"\\]|\\.)*"|[^,]+/g) ?? ['']).map(v => q(v.replace(/^"|"$/g, '').replace(/\\(.)/g, '$1'))).join(', ')})`
  throw new Error(`filter not supported here: ${expr}`)
}
function where(p) {
  const parts = []
  for (const [k, v] of p) {
    if (['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'].includes(k)) continue
    if (k === 'or') parts.push('(' + v.slice(1, -1).split(/,(?=\w+\.(?:not\.)?\w+\.)/).map(c => cond(c.slice(0, c.indexOf('.')), c.slice(c.indexOf('.') + 1))).join(' OR ') + ')')
    else parts.push(cond(k, v))
  }
  return parts.length ? ` WHERE ${parts.join(' AND ')}` : ''
}
const cols = s => !s || s === '*' ? '*' : s.split(',').map(c => id(c.trim())).join(', ')

async function rest(req, path, p, body) {
  const token = (req.headers.authorization ?? '').replace('Bearer ', '')
  const role = token === SERVICE ? 'service_role' : token.startsWith('local.') ? 'authenticated' : 'anon'
  const prefer = req.headers.prefer ?? '', one = (req.headers.accept ?? '').includes('pgrst.object')
  return db.transaction(async t => {
    await t.exec(`SET LOCAL ROLE ${role}; SELECT set_config('request.uid', ${q(role === 'authenticated' ? USER.id : '')}, true)`)
    const json = async s => (await t.query(`WITH r AS (${s}) SELECT coalesce(json_agg(r), '[]')::text AS j, count(*)::int AS n FROM r`)).rows[0]
    if (path.startsWith('rpc/')) {
      const args = Object.entries(body ?? {}).map(([k, v]) => `${id(k)} => ${q(v)}`).join(', ')
      await t.query(`SELECT public.${id(path.slice(4))}(${args})`)
      return { status: 204 }
    }
    const table = `public.${id(path)}`
    let out
    if (req.method === 'GET' || req.method === 'HEAD') {
      const order = p.get('order')?.split(',').map(o => { const [c, dir] = o.split('.'); return `${id(c)} ${dir === 'desc' ? 'DESC NULLS LAST' : 'ASC'}` }).join(', ')
      const limit = Math.min(Number(p.get('limit') ?? 1000), 1000)   // same silent cap as Supabase
      out = await json(`SELECT ${cols(p.get('select'))} FROM ${table}${where(p)}${order ? ` ORDER BY ${order}` : ''} LIMIT ${limit} OFFSET ${Number(p.get('offset') ?? 0)}`)
      if (prefer.includes('count=')) out.total = (await t.query(`SELECT count(*)::int n FROM ${table}${where(p)}`)).rows[0].n
    } else {
      const returning = ` RETURNING ${cols(p.get('select'))}`
      if (req.method === 'POST') {
        const list = [].concat(body), names = [...new Set(list.flatMap(Object.keys))].map(id).join(', ')
        const pk = p.get('on_conflict')?.split(',').map(id).join(', ')
          ?? (await t.query(`SELECT string_agg(quote_ident(a.attname), ', ') k FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey) WHERE i.indrelid = '${table}'::regclass AND i.indisprimary`)).rows[0].k
        const conflict = prefer.includes('ignore-duplicates') ? ` ON CONFLICT (${pk}) DO NOTHING`
          : prefer.includes('merge-duplicates') ? ` ON CONFLICT (${pk}) DO UPDATE SET ${names.split(', ').map(n => `${n} = EXCLUDED.${n}`).join(', ')}` : ''
        out = await json(`INSERT INTO ${table} (${names}) SELECT ${names} FROM json_populate_recordset(null::${table}, ${q(JSON.stringify(list))})${conflict}${returning}`)
      } else if (req.method === 'PATCH') {
        const set = Object.keys(body).map(k => `${id(k)} = (SELECT ${id(k)} FROM json_populate_record(null::${table}, ${q(JSON.stringify(body))}))`).join(', ')
        out = await json(`UPDATE ${table} SET ${set}${where(p)}${returning}`)
      } else out = await json(`DELETE FROM ${table}${where(p)}${returning}`)
      if (!prefer.includes('return=representation')) return { status: 204 }
    }
    if (one) return out.n === 1 ? { status: 200, text: out.j.slice(1, -1) } : { status: 406, text: JSON.stringify({ code: 'PGRST116', message: `${out.n} rows` }) }
    return { status: 200, text: out.j, range: `0-${Math.max(0, out.n - 1)}/${out.total ?? '*'}` }
  })
}

// Stand-in for Gemini. Typed text: every "rm15 nasi lemak" in it becomes a row. A file: whatever JSON the test
// wrote into it after %%ANSWER, so a test decides what the AI "read".
function gemini(parts) {
  const text = parts.map(p => p.text ?? '').join('\n'), file = parts.find(p => p.inlineData)
  if (file) { const m = /%%ANSWER([\s\S]*)/.exec(Buffer.from(file.inlineData.data, 'base64').toString()); return m ? m[1] : '{"type":"expense","amount":0}' }
  const typed = /into the JSON schema above:\n"([\s\S]*?)"\n/.exec(text)?.[1]
  if (typed === undefined) return text.includes('JSON object mapping each merchant') ? '{}' : 'Local test answer.'
  return JSON.stringify(typed.split(/[,;，]/).filter(s => /\d/.test(s)).map(s => ({ type: 'expense', amount: Number(/\d+(\.\d+)?/.exec(s)[0]), expense_category: 'restaurant', merchant_name: s.replace(/rm|[\d.]/gi, '').trim(), description: '', account_name: 'Cash', transaction_date: day(0) })))
}

const telegramLog = [], files = new Map()
const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=', 'base64')
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url')
const exp = Math.floor(Date.now() / 1000) + 7 * 86400
const user = { id: USER.id, email: USER.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: { full_name: 'Tan Ah Kow' }, created_at: new Date().toISOString() }
const TOKEN = `local.${b64({ sub: USER.id, exp, role: 'authenticated' })}.x`

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'), chunks = []
  for await (const c of req) chunks.push(c)
  const bytes = Buffer.concat(chunks), raw = bytes.toString(), body = raw && !url.pathname.startsWith('/storage/v1/object/receipts/') ? JSON.parse(raw) : null
  const send = (status, text = '', extra = {}) => res.writeHead(status, {
    'Content-Type': 'application/json', 'Access-Control-Allow-Origin': `http://localhost:${APP_PORT}`,
    'Access-Control-Allow-Headers': req.headers['access-control-request-headers'] ?? '*', 'Access-Control-Allow-Methods': '*',
    'Access-Control-Expose-Headers': 'Content-Range', ...extra }).end(req.method === 'HEAD' ? '' : text)
  try {
    if (req.method === 'OPTIONS') return send(200)
    if (/^\/v1beta\/models\/[\w.-]+:generateContent$/.test(url.pathname)) return send(200, JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: gemini(body.contents[0].parts) }] } }], usageMetadata: { promptTokenCount: 1, totalTokenCount: 2 } }))
    // stand-in for the Telegram Bot API: remembers what the bot said, GET /telegram-log shows it
    if (url.pathname === '/telegram-log') return send(200, JSON.stringify(telegramLog))
    if (url.pathname.startsWith('/botlocal/')) { telegramLog.push({ method: url.pathname.slice(10), ...body }); return send(200, '{"ok":true,"result":{"message_id":1,"file_path":"photo.jpg"}}') }
    if (url.pathname.startsWith('/file/botlocal/')) return res.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(JPEG)
    // stand-in for Supabase Storage, bucket "receipts" (the access rules are tested in supabase/tests)
    if (url.pathname.startsWith('/storage/v1/')) {
      const path = decodeURIComponent(url.pathname.slice('/storage/v1/object/'.length))
      if (req.method === 'DELETE') { for (const p of body.prefixes) files.delete(p); return send(200, '[]') }
      if (path === 'sign/receipts') return send(200, JSON.stringify(body.paths.map(p => files.has(p) ? { path: p, signedURL: `/object/sign/receipts/${p}?token=x`, error: null } : { path: p, signedURL: null, error: 'not found' })))
      if (path.startsWith('sign/receipts/') && req.method === 'POST') return files.has(path.slice(14)) ? send(200, JSON.stringify({ signedURL: `/object/${path}?token=x` })) : send(400, '{"message":"Object not found"}')
      if (path.startsWith('sign/receipts/')) return res.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(files.get(path.slice(14)))
      if (req.method === 'GET') return files.has(path.slice(9)) ? send(200, files.get(path.slice(9)), { 'Content-Type': 'image/jpeg' }) : send(400, '{"message":"Object not found"}')
      const from = bytes.indexOf(Buffer.from([0xff, 0xd8])), to = bytes.lastIndexOf(Buffer.from([0xff, 0xd9]))   // the JPEG inside the form data
      if (from < 0) return send(400, '{"message":"not a JPEG"}')
      files.set(path.slice('receipts/'.length), bytes.subarray(from, to + 2))
      return send(200, JSON.stringify({ Key: path, Id: 'x' }))
    }
    if (url.pathname === '/auth/v1/user') return (req.headers.authorization ?? '').endsWith(TOKEN) ? send(200, JSON.stringify(user)) : send(401, '{"message":"no session"}')
    if (url.pathname === '/auth/v1/token') {
      const ok = url.searchParams.get('grant_type') === 'refresh_token' || (body.email === USER.email && body.password === USER.password)
      return ok ? send(200, JSON.stringify({ access_token: TOKEN, token_type: 'bearer', expires_in: 7 * 86400, expires_at: exp, refresh_token: 'local', user })) : send(400, '{"error_code":"invalid_credentials","msg":"Invalid login credentials"}')
    }
    if (url.pathname === '/auth/v1/admin/users' && req.method === 'POST') { await db.query('INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES ($1, $2, $3)', [body.id, body.email, body.user_metadata]); return send(200, '{}') }
    if (url.pathname.startsWith('/auth/')) return send(204)
    const r = await rest(req, url.pathname.replace('/rest/v1/', ''), url.searchParams, body)
    send(r.status, r.text, r.range ? { 'Content-Range': r.range } : {})
  } catch (e) {
    console.error('[local db]', req.method, req.url.slice(0, 200), '→', e.message)
    send(400, JSON.stringify({ code: e.code ?? 'XX000', message: e.message }))
  }
}).listen(DB_PORT, '127.0.0.1', () => console.log(`[local db] fake Supabase on 127.0.0.1:${DB_PORT}`))

if (!process.argv.includes('--db-only')) {
  const blank = Object.fromEntries(['TELEGRAM_BOT_TOKEN', 'WHATSAPP_TOKEN', 'WHATSAPP_APP_SECRET', 'RESEND_API_KEY', 'USAGE_INGEST_URL', 'USAGE_INGEST_KEY', 'VAPID_PRIVATE_KEY'].map(k => [k, '']))
  spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '-p', String(APP_PORT)], {
    stdio: 'inherit',
    env: { ...process.env, ...blank, NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${DB_PORT}`, NEXT_PUBLIC_SUPABASE_ANON_KEY: ANON, SUPABASE_SERVICE_ROLE_KEY: SERVICE,
      ADMIN_USERNAME: 'ADMIN', ADMIN_PASSWORD: 'local-admin', ADMIN_SECRET: 'local', CRON_SECRET: 'local',
      TELEGRAM_BOT_TOKEN: 'local', TELEGRAM_API_BASE: `http://127.0.0.1:${DB_PORT}`, GEMINI_API_KEY: 'local', GEMINI_API_BASE: `http://127.0.0.1:${DB_PORT}` },
  }).on('exit', c => process.exit(c ?? 0))
}
