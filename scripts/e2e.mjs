// The real app on this PC with fake data, a fake AI and a fake Telegram, used the way a person uses it.
//   node scripts/e2e.mjs            starts scripts/local-test.mjs itself, or uses the one already running
// Run before a release; `npm test` covers the parts that do not need the app running.
import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { PDFDocument, StandardFonts } from 'pdf-lib'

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

  // ── my own money: one bank says "out", the other says "in", weeks apart ──
  const booked = async amount => (await db(`transactions?select=type,account_name,to_account_name,transaction_date&user_id=eq.${UID}&amount=eq.${amount}&order=transaction_date`)).map(t => [t.type, t.account_name, t.to_account_name, t.transaction_date])
  const from = (bank_name, rows, info = {}) => upload(statement(rows, { bank_name, ...info }))
  /** what the review screen sends: every row on the statement's account, a transfer into it keeps the other end */
  const keep = (read, account = read.detectedAccount.name) => post('/api/ingest/save', { batchId: read.batchId, createAccount: null, transactions: read.transactions.map(t => t.type === 'transfer' && t.to_account_name === account ? t : { ...t, account_name: account }),
    statementSync: { account_name: account, closing_balance: null, statement_date: null, last4: read.detectedAccount?.last4 } })
  const money = async () => [await balance('E-Wallet'), await balance('Maybank Savings')].map(n => Math.round(n * 100))
  const [w0, m0] = await money()
  const out = () => from('E-Wallet', [line('DuitNow TAN AH KOW', 640.25, { transaction_date: day(-9) }), line('Kopi', 6.5, { transaction_date: day(-9) })])
  const into = () => from('Maybank Savings', [line('IBG CREDIT', 640.25, { type: 'income', income_category: 'other_income', expense_category: null, transaction_date: day(-8) })])
  await keep(await out())
  assert.deepEqual(await booked(640.25), [['transfer', 'E-Wallet', null, day(-9)]], 'my name on it: my money, not spending')
  assert.deepEqual(await money(), [w0 - 64675, m0], 'it left, and has not arrived anywhere yet')
  const second = await into()
  assert.deepEqual([second.transactions[0].joins, second.transactions[0].type, second.transactions[0].account_name, second.transactions[0].to_account_name], [day(-9), 'transfer', 'E-Wallet', 'Maybank Savings'], 'the review screen says so before it is saved')
  assert.equal((await keep(second)).mergedTransfers, 1)
  const one = [['transfer', 'E-Wallet', 'Maybank Savings', day(-9)]]
  assert.deepEqual([await booked(640.25), await money()], [one, [w0 - 64675, m0 + 64025]], 'one row that knows both ends, and it arrived')
  for (const again of [await out(), await into()]) if (again.transactions.length) await keep(again)
  assert.deepEqual([await booked(640.25), await money(), (await booked(6.5)).length], [one, [w0 - 64675, m0 + 64025], 1], 'both statements once more: nothing new')
  await keep(await from('Shop Bank', [line('ACMEPARTS SDN BHD', 640.25, { transaction_date: day(-8) })]))
  assert.deepEqual((await booked(640.25)).map(r => r[0]), ['transfer', 'expense'], 'a supplier who got the same amount is still a supplier')
  // typed in on the day itself, then both statements arrive
  await db('transactions', { method: 'POST', body: JSON.stringify([{ user_id: UID, type: 'transfer', amount: 321, account_name: 'E-Wallet', to_account_name: 'Maybank Savings', transaction_date: day(-6), ledger: 'personal' }]) })
  await keep(await from('Maybank Savings', [line('FUND TRANSFER', 321, { type: 'income', income_category: 'other_income', expense_category: null, transaction_date: day(-6) })]))
  await keep(await from('E-Wallet', [line('DuitNow Transfer', 321, { transaction_date: day(-6) })]))
  assert.deepEqual([await booked(321), await money()], [[['transfer', 'E-Wallet', 'Maybank Savings', day(-6)]], [w0 - 96775, m0 + 96125]], 'typed once, printed twice: one row')
  // through a third account, whose statement comes last
  const mineIs = { description: 'DuitNow TAN AH KOW', merchant_name: 'TAN AH KOW' }, came = { ...mineIs, type: 'income', income_category: 'other_income', expense_category: null }
  const banks = ['Bank A', 'E-Wallet', 'Maybank Savings'], before3 = await Promise.all(banks.map(balance))
  await keep(await from('Bank A', [line('x', 432.1, { ...mineIs, transaction_date: day(-5) })]))
  await keep(await from('Maybank Savings', [line('x', 432.1, { ...came, transaction_date: day(-4) })]))
  const middle = () => from('E-Wallet', [line('x', 432.1, { ...came, transaction_date: day(-5) }), line('x', 432.1, { ...mineIs, transaction_date: day(-4) })])
  await keep(await middle())
  const route = async () => (await booked(432.1)).map(t => t.slice(0, 3)), two = [['transfer', 'Bank A', 'E-Wallet'], ['transfer', 'E-Wallet', 'Maybank Savings']]
  assert.deepEqual(await route(), two, 'two movements, not one with two loose ends')
  const again3 = await middle(); if (again3.transactions.length) await keep(again3)
  assert.deepEqual(await route(), two, 'the same statement again: nothing new')
  const moved3 = (await Promise.all(banks.map(balance))).map((b, i) => Math.round((b - before3[i]) * 100))
  assert.deepEqual(moved3.slice(1), [0, 43210], 'it only passed through the middle')
  done('a transfer between my own accounts is one row, whichever way it comes in')

  // ── scanned on the day, typed on the day, and weeks later the statement prints them all ──
  const seen = async amount => (await db(`transactions?select=id,merchant_name,description,account_name,expense_category&user_id=eq.${UID}&amount=eq.${amount}&order=id`))
  const scan = async (name, amount) => { const read = await upload(line(name, amount, { account_name: 'Cash', expense_category: 'grocery', transaction_date: day(-4) }), 'image'); return (await post('/api/ingest/save', { batchId: read.batchId, transactions: read.transactions, createAccount: null, statementSync: null })).insertedIds[0] }
  const receipt = await scan('KEDAI HIJAU SDN BHD', 73.6); await scan('TILL BRAND', 47.2)
  await db('transactions', { method: 'POST', body: JSON.stringify([{ user_id: UID, type: 'expense', amount: 118, account_name: 'E-Wallet', merchant_name: 'TNB', description: 'TNB', expense_category: 'electricity_tnb', transaction_date: day(-4), ledger: 'personal' }]) })
  const paper = () => from('E-Wallet', [line('KEDAI HIJAU-PENANG', 73.6), line('REST SAYUR', 47.2, { transaction_date: day(-4) }), line('DR-ECP', 118, { transaction_date: day(-4) })])
  assert.equal((await keep(await paper())).mergedManual, 2)
  assert.deepEqual(await seen(73.6), [{ id: receipt, merchant_name: 'KEDAI HIJAU SDN BHD', description: 'KEDAI HIJAU-PENANG', account_name: 'E-Wallet', expense_category: 'grocery' }], 'the scanned row, so its photo too')
  assert.deepEqual((await seen(118)).map(t => [t.merchant_name, t.description, t.expense_category]), [['TNB', 'DR-ECP', 'electricity_tnb']], 'the bank does not say TNB, the account and the day do')
  assert.equal((await seen(47.2)).length, 2, 'typed as cash under another name: not joined on a guess')
  const asks = await (await app('/tidy')).text()
  assert.ok(asks.includes('这两笔是同一笔钱吗？') && asks.includes('TILL BRAND') && asks.includes('REST SAYUR'), 'asked instead')
  assert.equal((await paper()).transactions.length, 0, 'the same statement again: every line is known')
  done('a receipt or a typed payment is not booked again by the statement')

  // ── which account is this statement? the number says it ──
  await db(`accounts?name=eq.${encodeURIComponent('Maybank Savings')}`, { method: 'PATCH', body: JSON.stringify({ account_number: '1000-1234-5678' }) })
  const known = await from('Some Bank Berhad', [line('x', 1)], { account_number: 'XXXX XXXX 5678' })
  assert.deepEqual([known.detectedAccount?.name, known.detectedAccount?.other_number, known.candidateAccount], ['Maybank Savings', undefined, null], 'typed in full, printed with stars')
  const other = await from('Maybank', [line('x', 1)], { account_number: '5000 0000 9012' })
  assert.deepEqual([other.detectedAccount?.name, other.detectedAccount?.other_number, other.candidateAccount?.suggested_name], ['Maybank Savings', '5678', 'Maybank'], 'the same bank, another number: both are offered')
  await keep(await from('E-Wallet', [line('Teh', 2.2)], { account_number: '0123454321' }))
  assert.equal((await db('accounts?select=account_number&name=eq.E-Wallet'))[0].account_number, '4321', 'learned from the statement')
  done('a statement is recognised by its account number')

  // ── a real PDF: read without the AI, proved by its balances, and a second file that prints the same days books nothing twice ──
  const dmy = d => d.split('-').reverse().join('/'), rm = n => n.toFixed(2)
  const paperPdf = async (rows, opening) => {      // rows: [date, words, more words, out, in]
    const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica), page = doc.addPage([595, 842])
    const put = (x, y, text, right) => page.drawText(text, { x: right ? x - font.widthOfTextAtSize(text, 7) : x, y: 842 - y, size: 7, font })
    put(40, 40, 'CIMB Bank Berhad'); put(40, 60, `Statement Date ${dmy(day(-1))}`); put(40, 80, `Account No 70-${randomUUID().replace(/\D/g, '').slice(0, 5).padEnd(5, '1')}8899`)
    for (const [x, t] of [[50, 'Date'], [137, 'Description'], [316, 'Withdrawal'], [381, 'Deposits'], [502, 'Balance']]) put(x, 120, t)
    let y = 140, left = opening
    put(80, y, 'OPENING BALANCE'); put(550, y, rm(left), true)
    for (const [d, words, more, out, into] of rows) { left += (into ?? 0) - (out ?? 0); y += 20; put(37, y, `${dmy(d)} ${words}`); put(out ? 364 : 425, y, rm(out ?? into), true); put(550, y, rm(left), true); if (more) put(81, y += 9, more) }
    put(300, y + 30, 'CLOSING BALANCE'); put(550, y + 30, rm(left), true)
    return new File([await doc.save()], 's.pdf', { type: 'application/pdf' })
  }
  const send = async (file, type = 'pdf') => { const fd = new FormData(); fd.set('type', type); fd.set('file', file); const r = await app('/api/ingest', { method: 'POST', body: fd }); return { status: r.status, ...(await r.json()) } }
  await db('accounts', { method: 'POST', body: JSON.stringify([{ user_id: UID, name: 'House Bank', institution: 'CIMB Bank', account_type: 'bank', balance: 0 }]) })
  const october = [[day(-40), 'DUITNOW TO ACCOUNT', 'KEDAI JAGUNG SDN BHD', 365], [day(-35), 'DUITNOW TO ACCOUNT', 'TAN AH KOW', null, 2000], [day(-33), 'I-PYMT TO LOAN/FINANCING', '', 1200]]
  const p1 = await send(await paperPdf(october, 500))
  assert.deepEqual([p1.noAi, p1.reconcile?.diff, p1.detectedAccount?.name], [true, 0, 'House Bank'], JSON.stringify(p1).slice(0, 300))
  assert.deepEqual(p1.transactions.map(t => [t.type, t.amount, t.expense_category, t.to_account_name]), [['expense', 365, 'other_expense', null], ['transfer', 2000, null, 'House Bank'], ['expense', 1200, 'loan_repayment', null]])
  await keep(p1); assert.equal(await balance('House Bank'), 435, 'without a closing balance the rows move it: −365 + 2,000 − 1,200')
  const p2 = await send(await paperPdf([...october, [day(-3), 'DUITNOW TO ACCOUNT', 'KEDAI JAGUNG SDN BHD', 365]], 500))
  assert.deepEqual([p2.transactions.length, p2.duplicates.length + p2.suspected.length], [1, 3], 'a longer file over the same days: only its new line')
  // the AI once read the same paper in its own words
  const aiRead = await upload(statement([line('Jagung kernel shop', 365, { transaction_date: day(-40) }), line('Another shop', 365, { transaction_date: day(-20) })], { bank_name: 'CIMB Bank', statement_period_start: day(-45), statement_period_end: day(-15) }))
  assert.deepEqual([aiRead.noAi, aiRead.transactions.map(t => t.merchant_name), aiRead.suspected.map(t => t.merchant_name)], [undefined, ['Another shop'], ['Jagung kernel shop']])
  done('a bank PDF is read without AI, and two files with the same days book once')

  // ── the Excel template (here as .csv) ──
  const sheet = text => send(new File([text], 't.csv', { type: 'text/csv' }), 'sheet')
  const typedSheet = `日期,说明,出（花掉）,进（收到）,我的户口,另一个户口,分类,个人或生意\n${dmy(day(-2))},Nasi kandar pagi,8.35,,House Bank,,吃,\n,Simpan,50,,,E-Wallet,,\n,Kotak,61.7,,,,,生意`
  const t1 = await sheet(typedSheet)
  assert.deepEqual([t1.noAi, t1.transactions?.map(t => [t.type, t.amount, t.account_name, t.to_account_name, t.expense_category, t.ledger])], [true, [['expense', 8.35, 'House Bank', null, 'restaurant', 'personal'], ['transfer', 50, 'House Bank', 'E-Wallet', null, 'personal'], ['expense', 61.7, 'House Bank', null, 'other_expense', 'business']]], JSON.stringify(t1).slice(0, 300))
  assert.equal((await post('/api/ingest/save', { batchId: t1.batchId, transactions: t1.transactions, createAccount: null, statementSync: null })).insertedIds.length, 3)
  const t2 = await sheet(`${typedSheet}\n,Teh,2.15,,,,,`)
  assert.deepEqual([t2.transactions.map(t => t.description), t2.suspected.length], [['Teh'], 3], 'the same file with one line more: only that line')
  const t3 = await sheet('日期,说明,出,进,我的户口\nabc,x,5,,House Bank'), t4 = await sheet(`日期,说明,出,进,我的户口\n${day(-2)},x,5,,No Such Bank`)
  assert.deepEqual([t3.status, t4.status], [422, 422]); assert.match(t3.error, /第 2 行/); assert.match(t4.error, /No Such Bank/)
  assert.equal((await keep(await send(await paperPdf([[day(-2), 'DUITNOW QR', 'NASI KANDAR ABU', 8.35]], 100)))).mergedManual, 1, 'the statement that comes later finds the typed line')
  done('the Excel template is read without AI, and never books twice')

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

  // ── the same pages for one book at a time ──
  for (const p of ['/dashboard', '/forecast', '/transactions', '/accounts']) for (const [book, own] of [['personal', 'E-Wallet'], ['business', 'Shop Bank']]) {
    const r = await app(p, { headers: { cookie: `${cookie}; book=${book}` } }), seen = (await r.text()).replace(/<script[\s\S]*?<\/script>/g, '')
    assert.equal(r.status, 200, `${p} ${book}`)
    assert.ok(!/>(?:[^<]*\W)?(?:NaN|undefined)\W/.test(seen), `${p} ${book} shows NaN or undefined`)
    if (p === '/accounts') assert.ok(seen.includes(own) && !seen.includes(book === 'personal' ? 'Shop Bank' : 'E-Wallet'), `${book}: only its own accounts`)
  }
  done('one book at a time')
  assert.equal((await app('/no-such-page')).status, 404)
  console.log('e2e: all checks passed')
} finally { stop() }
