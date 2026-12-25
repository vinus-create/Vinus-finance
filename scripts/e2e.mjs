// The real app on this PC with fake data, a fake AI and a fake Telegram, used the way a person uses it.
//   node scripts/e2e.mjs            starts scripts/local-test.mjs itself, or uses the one already running
// Run before a release; `npm test` covers the parts that do not need the app running.
import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const APP = 'http://localhost:3100', DB = 'http://127.0.0.1:54321', UID = '11111111-1111-4111-8111-111111111111'
const up = () => fetch(`${APP}/login`).then(r => r.ok, () => false)
let server = null
if (!(await up())) {
  server = spawn(process.execPath, [fileURLToPath(new URL('local-test.mjs', import.meta.url))], { stdio: 'ignore' })
  for (let i = 0; i < 60 && !(await up()); i++) await new Promise(r => setTimeout(r, 1000))
}
const stop = () => {
  if (server && process.platform === 'win32') spawn('taskkill', ['/pid', String(server.pid), '/T', '/F'], { stdio: 'ignore' })   // the app server is a child of it
  else server?.kill()
}

const session = await (await fetch(`${DB}/auth/v1/token?grant_type=refresh_token`, { method: 'POST', body: '{}' })).json()
const cookie = `sb-127-auth-token=base64-${Buffer.from(JSON.stringify(session)).toString('base64url')}; lang=zh`
const db = async (q, init = {}) => { const r = await fetch(`${DB}/rest/v1/${q}`, { ...init, headers: { Authorization: 'Bearer local-service-role', 'Content-Type': 'application/json', ...init.headers } }); return r.status === 204 ? null : r.json() }
const app = (path, init = {}) => fetch(APP + path, { redirect: 'manual', ...init, headers: { cookie, ...init.headers } })
const post = async (path, body) => { const r = await app(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return r.json() }
/** A "statement": the fake AI answers with exactly what stands in the file. */
const upload = async (answer, type = 'pdf', pad = 0) => {
  const fd = new FormData(); fd.set('type', type)
  fd.set('file', new File([`%PDF-fake ${randomUUID()}${' '.repeat(pad)}%%ANSWER${JSON.stringify(answer)}`], type === 'image' ? 'r.jpg' : 's.pdf', { type: type === 'image' ? 'image/jpeg' : 'application/pdf' }))
  const r = await app('/api/ingest', { method: 'POST', body: fd }); return { status: r.status, ...(await r.json().catch(() => ({}))) }
}
const balance = async name => Number((await db(`accounts?select=balance&name=eq.${encodeURIComponent(name)}`))[0].balance)
const year = new Date().getFullYear(), day = n => new Date(Date.now() + n * 864e5).toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' })
const line = (description, amount, more = {}) => ({ type: 'expense', amount, expense_category: 'other_expense', merchant_name: description, description, transaction_date: day(-3), account_name: 'Bank A', ...more })
const statement = (transactions, info = {}) => ({ account_info: { bank_name: 'Bank A', account_number: '', account_holder: 'X', account_type: 'bank', opening_balance: null, closing_balance: null, statement_period_start: day(-30), statement_period_end: day(-1), statement_date: null, currency: 'MYR', ...info }, transactions })
const save = (read, extra = {}) => post('/api/ingest/save', { batchId: read.batchId, transactions: read.transactions.map(t => ({ ...t, account_name: 'Bank A' })), createAccount: null, statementSync: null, ...extra })
const done = m => console.log(`  ok  ${m}`)

try {
  // ── one import, saved twice at the same moment, then once more ──
  const before = await balance('Bank A')
  const a = await upload(statement([line('Double tap', 77.7), line('Same day same price', 5), line('Same day same price', 5)]))
  assert.equal(a.transactions.length, 3); assert.ok(a.transactions.every(t => t.id))
  const twice = await Promise.all([save(a), save(a)])
  assert.ok(twice.every(r => r.success), JSON.stringify(twice))
  assert.equal(twice[0].insertedIds.length + twice[1].insertedIds.length, 3)
  assert.equal((await save(a)).insertedIds.length, 0)
  assert.equal((await db(`transactions?select=id&import_batch_id=eq.${a.batchId}`)).length, 3)
  assert.equal(Math.round((before - await balance('Bank A')) * 100), 8770, 'and the balance moved once')
  assert.equal((await db(`import_batches?select=inserted_rows&id=eq.${a.batchId}`))[0].inserted_rows, 3, 'the record still says 3 after the empty third try')
  done('the same save sent three times books once')

  // ── import, delete the import, import again: the tax relief follows the transactions ──
  const course = () => statement([line('Kursus A', 1000, { expense_category: 'education', is_tax_deductible: true })])
  const taxPage = async () => /RM(?:<!-- -->|\s|&nbsp;)*([\d,]+\.\d\d)(?:(?!RM).)*?\/ RM (?:<!-- -->)?7,000/s.exec((await (await app(`/tax?year=${year}`)).text()))?.[1]
  const c1 = await upload(course()); await save(c1)
  assert.equal(await taxPage(), '1000.00')
  await app(`/api/ingest/batch/${c1.batchId}`, { method: 'DELETE' })
  assert.equal(await taxPage(), undefined, 'deleted: nothing to claim')
  await save(await upload(course()))
  assert.equal(await taxPage(), '1000.00', 'imported again: still RM1,000')
  done('tax relief is not counted twice')

  // ── closing balance and the reading score ──
  const good = await upload(statement([line('Lunch', 10), line('Salary', 110, { type: 'income', income_category: 'salary', expense_category: null })], { opening_balance: 100, closing_balance: 200, statement_date: day(-1) }))
  assert.equal(good.reconcile.diff, 0)
  assert.equal(Number((await db(`import_batches?select=reconcile_diff&id=eq.${good.batchId}`))[0].reconcile_diff), 0)
  const s = await save(good, { statementSync: { account_name: 'Bank A', closing_balance: 200, statement_date: day(-1) } })
  assert.equal(s.warning, undefined); assert.equal(await balance('Bank A'), 200, 'the printed balance wins')
  done('a statement that adds up sets the balance')

  // ── what the AI could not read is asked, not guessed ──
  const holes = await upload(statement([line('No date', 9, { transaction_date: null }), line('Wrong way round', 9, { transaction_date: `${year - 1}-01-02` }), line('Text amount', '1,234.50'), line('No amount', null), line('Fine', 3)]))
  assert.deepEqual(holes.transactions.map(t => [t.merchant_name, !!t.date_unknown, t.amount]), [['No date', true, 9], ['Wrong way round', true, 9], ['Text amount', false, 1234.5], ['No amount', false, 0], ['Fine', false, 3]])
  assert.equal((await upload({ ...line('Receipt without date', 12), transaction_date: null }, 'image')).transactions[0].date_unknown, true)
  done('missing dates and amounts are marked')

  // ── an answer that makes no sense reaches the owner on Telegram ──
  await db('app_config', { method: 'POST', body: JSON.stringify([{ key: 'alert_user_id', value: UID }]) })
  const broken = new FormData(); broken.set('type', 'pdf'); broken.set('file', new File(['%PDF-fake %%ANSWER{"transactions": [oops'], 's.pdf', { type: 'application/pdf' }))
  assert.equal((await app('/api/ingest', { method: 'POST', body: broken })).status, 500)
  assert.ok((await (await fetch(`${DB}/telegram-log`)).json()).some(m => m.chat_id === 4242 && /Reading a pdf/.test(m.text)), 'the owner hears about it')
  done('a failure is reported on Telegram')

  // ── too big ──
  const big = await upload(statement([line('x', 1)]), 'pdf', 5 * 1024 * 1024)
  assert.equal(big.status, 413); assert.match(big.error, /4\.4 MB/)
  done('a file over 4.4 MB is refused with a reason')

  // ── Telegram ──
  const secret = createHmac('sha256', 'local').update('vinus-finance-webhook').digest('hex')
  const chat = { chat: { id: 4242 }, from: { id: 4242, first_name: 'Tan' }, date: Math.floor(Date.now() / 1000) }
  const bot = body => fetch(`${APP}/api/telegram/webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-telegram-bot-api-secret-token': secret }, body: JSON.stringify(body) })
  const said = async () => (await (await fetch(`${DB}/telegram-log`)).json()).at(-1).text
  const fromBot = async () => (await db(`transactions?select=merchant_name,amount&user_id=eq.${UID}&notes=eq.Telegram&order=amount`)).map(t => [t.merchant_name, Number(t.amount)])
  assert.equal((await fetch(`${APP}/api/telegram/webhook`, { method: 'POST', body: '{}' })).status, 401)
  await bot({ message: { ...chat, message_id: 7, text: 'rm12.5 nasi lemak, rm5 kopi' } })
  assert.deepEqual(await fromBot(), [['kopi', 5], ['nasi lemak', 12.5]], 'both things in one message')
  await bot({ message: { ...chat, message_id: 7, text: 'rm12.5 nasi lemak, rm5 kopi' } })
  assert.equal((await fromBot()).length, 2, 'delivered twice, saved once')
  await bot({ edited_message: { ...chat, message_id: 7, text: 'rm15 nasi lemak, rm5 kopi' } })
  assert.deepEqual(await fromBot(), [['kopi', 5], ['nasi lemak', 15]], 'corrected, not added'); assert.match(await said(), /Updated/)
  await bot({ edited_message: { ...chat, message_id: 7, text: 'rm15 nasi lemak' } })
  assert.deepEqual(await fromBot(), [['nasi lemak', 15]], 'the line taken out is gone')
  await bot({ message: { ...chat, message_id: 8, text: 'rm1 a, rm2 b' } })
  await bot({ edited_message: { ...chat, message_id: 9, text: '/undo' } }); assert.equal((await fromBot()).length, 3, 'an edited command does nothing')
  await bot({ message: { ...chat, message_id: 10, text: '/undo' } }); assert.deepEqual(await fromBot(), [['nasi lemak', 15]], 'undo takes back the whole last message')
  await bot({ callback_query: { id: '1', from: { id: 4242 }, data: 'discard', message: { message_id: 11, chat: { id: 4242 } } } })
  done('Telegram: one message, one record; editing corrects it')

  // ── the year in one pack ──
  await db(`transactions?merchant_name=eq.${encodeURIComponent('Kursus A')}`, { method: 'PATCH', body: JSON.stringify({ receipt_url: `${UID}/kursus.jpg` }) })
  const pack = await (await app(`/api/tax-pack?year=${year}`, { headers: { cookie: cookie.replace('lang=zh', 'lang=en') } })).json()
  assert.deepEqual(pack.files.map(f => f.name), ['1-summary.html', '2-tax-reliefs.csv', '3-business-profit.csv', '4-all-transactions.csv'])
  assert.match(pack.files[0].text, /Kursus A/); assert.ok(!/[\u3400-\u9fff]|NaN|undefined/.test(pack.files[0].text.replace('Microsoft YaHei', '')))
  assert.equal(pack.files[3].text.split('\r\n').length - 1, (await db(`transactions?select=id&user_id=eq.${UID}&transaction_date=gte.${year}-01-01&transaction_date=lte.${year}-12-31`)).length, 'every transaction of the year')
  assert.deepEqual([pack.missing, pack.photos], [0, [{ name: `receipts/tax-relief/${day(-3)} RM1000.00 Kursus A.jpg`, path: `${UID}/kursus.jpg` }]])
  assert.notEqual((await fetch(`${APP}/api/tax-pack?year=${year}`, { redirect: 'manual' })).status, 200, 'only signed in')
  done('the tax pack holds the whole year')

  // ── every page opens, in every language, with the safety headers ──
  const head = await fetch(`${APP}/login`)
  assert.match(head.headers.get('content-security-policy') ?? '', /default-src 'self'/); assert.equal(head.headers.get('x-powered-by'), null)
  const pages = ['/dashboard', '/forecast', '/transactions', '/accounts', '/business', '/tidy', '/bills', '/loans', '/tax', '/insights', '/budgets', '/receipts', '/receivables', '/stocks', '/assets', '/savings-goals', '/payslip', '/reminders', '/settings']
  for (const p of pages) for (const lang of ['zh', 'en', 'ms']) {
    const r = await app(p, { headers: { cookie: cookie.replace('lang=zh', `lang=${lang}`) } }), html = await r.text()
    assert.equal(r.status, 200, `${p} ${lang}`)
    const seen = html.replace(/<script[\s\S]*?<\/script>/g, '')
    assert.ok(!/>(?:[^<]*\W)?(?:NaN|undefined|\[object Object\])\W/.test(seen), `${p} ${lang} shows NaN or undefined`)
    // names the demo user typed in Chinese stay Chinese, and so does the language button
    if (lang !== 'zh') assert.deepEqual(seen.replace(/房贷|车贷|旅行|猫粮|信用卡还款|中文/g, '').match(/[^<>"]*[\u3400-\u9fff][^<>"]*/g) ?? [], [], `${p} in ${lang} still has Chinese on it`)
  }
  done(`${pages.length} pages in 3 languages`)
  assert.equal((await app('/no-such-page')).status, 404)
  console.log('e2e: all checks passed')
} finally { stop() }
