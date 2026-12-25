// How well does the AI read statements?   Uses the real Gemini key from .env.local; one run costs about RM0.05 per model.
//   node scripts/ai-accuracy.mjs                                  the current default model
//   node scripts/ai-accuracy.mjs gemini-3.1-flash-lite …          compare models before changing one
//   node scripts/ai-accuracy.mjs --folder <folder with PDFs>      your own statements: opening + rows must equal closing
// The five statements are made up here, so every right answer is known. Nothing is saved anywhere.
import './ts-imports.mjs'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PDFDocument, StandardFonts } from 'pdf-lib'

try { process.loadEnvFile(new URL('../.env.local', import.meta.url)) } catch { /* the key may already be in the environment */ }
const { parsePDFTransaction, parseImageTransaction } = await import('../lib/ai/parser.ts')
const { default: sharp } = await import('sharp').catch(() => ({ default: null }))   // comes with Next; draws the made-up receipts
const { reconcile } = await import('../lib/utils/money.ts')
const { DEFAULT_MODEL } = await import('../lib/constants/ai-models.ts')

// ── made-up statements ──
let seed = 7
const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647, pick = a => a[Math.floor(rnd() * a.length)], sen = (lo, hi) => Math.round((lo + rnd() * (hi - lo)) * 100) / 100
const two = n => String(n).padStart(2, '0'), rm = n => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
const SHOPS = ['LOTUSS STORES', 'PETRONAS JLN BURMA', 'NASI KANDAR LINE CLEAR', '99 SPEEDMART 1204', 'GUARDIAN QUEENSBAY', 'MR DIY TANJUNG TOKONG', 'KOPITIAM AH SENG', 'AEON BIG PRAI', 'SHOPEE MALAYSIA', 'UNIFI BILL']
const SUPPLIERS = ['ACME PARTS SDN BHD', 'BATTERY WORLD TRADING', 'POS MALAYSIA BERHAD', 'JNT EXPRESS', 'META PLATFORMS ADS', 'TNB BERHAD']
const make = (n, money) => Array.from({ length: n }, (_, i) => { const d = 1 + Math.floor(i * 28 / n); return { date: `2026-03-${two(d)}`, d, ...money(i) } })
const books = (rows, open) => { let b = open; for (const r of rows) { b = Math.round((b + (r.in ? r.amount : -r.amount)) * 100) / 100; r.bal = b } return b }

const LAYOUTS = {
  'savings, 12.50- and 4,500.00+': () => {
    const rows = make(24, i => i === 3 ? { in: true, amount: 4500, text: ['SALARY CREDIT', 'KILANG ABC SDN BHD'] } : i % 9 === 5 ? { in: true, amount: sen(20, 300), text: ['INTER-BANK PAYMENT INTO A/C', 'LIM MEI LING *', 'DUITNOW 20260312' + i] } : { in: false, amount: sen(5, 260), text: ['SALE DEBIT', `${pick(SHOPS)} *`, String(100000 + i * 37)] })
    const open = 2310.55, close = books(rows, open)
    return { rows, open, close, lines: ['MAYBANK ISLAMIC BERHAD        PENYATA AKAUN / STATEMENT OF ACCOUNT', 'TAN AH KOW                       NOMBOR AKAUN: 157120062001', 'TARIKH PENYATA / STATEMENT DATE : 31/03/26', '', 'ENTRY DATE   TRANSACTION DESCRIPTION                  TRANSACTION AMOUNT   STATEMENT BALANCE', `             BEGINNING BALANCE                                               ${rm(open)}`,
      ...rows.flatMap(r => [`${two(r.d)}/03/26     ${r.text[0].padEnd(40)} ${(rm(r.amount) + (r.in ? '+' : '-')).padStart(14)}   ${rm(r.bal).padStart(12)}`, ...r.text.slice(1).map(t => `               ${t}`)]), '', `ENDING BALANCE :   ${rm(close)}`] }
  },
  'debit and credit columns': () => {
    const rows = make(30, i => i % 6 === 2 ? { in: true, amount: sen(200, 2400), text: [`DUITNOW TRF CR ${pick(['WONG KAH WAI', 'NUR AISYAH', 'SITI TRADING'])}`] } : { in: false, amount: sen(8, 900), text: [`${pick(['DR-ECP', 'JOMPAY', 'FPX PAYMENT', 'DEP-ECP'])} ${pick(SHOPS)}`] })
    const open = 890.1, close = books(rows, open)
    return { rows, open, close, lines: ['PUBLIC BANK BERHAD          Statement of Account', 'Account No. 3123456780      Statement Date 31 Mar 2026', 'LEE SIEW LAN', '', `DATE      TRANSACTION                                DEBIT        CREDIT        BALANCE`, `01/03     Balance From Last Statement                                           ${rm(open)}`,
      ...rows.map(r => `${two(r.d)}/03     ${r.text[0].padEnd(38)} ${(r.in ? '' : rm(r.amount)).padStart(10)}  ${(r.in ? rm(r.amount) : '').padStart(10)}  ${rm(r.bal).padStart(12)}`), `31/03     Closing Balance In This Statement                                     ${rm(close)}`] }
  },
  'credit card, payments marked CR': () => {
    const rows = make(22, i => i === 8 ? { in: true, amount: 1200, text: ["PAYMENT REC'D WITH THANKS"] } : i === 15 ? { in: true, amount: 45.9, text: ['REFUND LAZADA MALAYSIA'] } : { in: false, amount: sen(6, 480), text: [`${pick(SHOPS)}  GEORGETOWN MY`] })
    const open = 1534.2; let owe = open; for (const r of rows) owe = Math.round((owe + (r.in ? -r.amount : r.amount)) * 100) / 100
    return { card: true, rows, open, close: owe, lines: ['HSBC BANK MALAYSIA BERHAD     VISA PLATINUM CREDIT CARD STATEMENT', 'Card Number 4xxx xxxx xxxx 8812     Statement Date 31 MAR 2026', 'Statement period 01 MAR 2026 to 31 MAR 2026', '', 'Post Date   Trans Date   Transaction details                               Amount (RM)', `                         PREVIOUS STATEMENT BALANCE                        ${rm(open)}`,
      ...rows.map(r => `${two(Math.min(31, r.d + 1))} ${MON[2]}      ${two(r.d)} ${MON[2]}       ${r.text[0].padEnd(44)} ${rm(r.amount).padStart(10)}${r.in ? 'CR' : ''}`), `                         NEW STATEMENT BALANCE                             ${rm(owe)}`] }
  },
  'e-wallet history': () => {
    const rows = make(26, i => i % 8 === 0 ? { in: true, amount: pick([50, 100, 200]), text: ['Reload', 'Quick Reload Payment (via GO+ Balance)'] } : { in: false, amount: sen(1.2, 45), text: [pick(['DuitNow QR', 'RFID Payment', 'Payment', 'Parking']), pick(['KEDAI KOPI SIN CHONG', 'PLUS JURU', 'MYNEWS GURNEY', 'PENANG SMART PARKING'])] })
    const open = 88.4, close = books(rows, open)
    return { rows, open, close, lines: ["Touch 'n Go eWallet          Transaction History", 'Registered phone: 0124455667     Period: 1 March 2026 - 31 March 2026', `Opening balance RM${rm(open)}     Closing balance RM${rm(close)}`, '', 'Date        Status    Transaction Type    Reference       Description                     Amount       Wallet Balance',
      ...rows.map((r, i) => `${r.d}/3/2026   Success   ${r.text[0].padEnd(18)} ${20260300000 + i}   ${r.text[1].slice(0, 34).padEnd(34)} ${((r.in ? '+' : '-') + 'RM' + rm(r.amount)).padStart(12)}   RM${rm(r.bal)}`)] }
  },
  'company account, 70 rows on several pages': () => {
    const rows = make(70, i => i % 4 === 1 ? { in: true, amount: sen(300, 9000), text: [pick(['SHOPEE MOBILE MALAYSIA SPAY PAYOUT', 'LAZADA SELLER PAYOUT', 'TIKTOK SHOP SETTLEMENT'])] } : { in: false, amount: sen(12, 5200), text: [`IBG TRANSFER ${pick(SUPPLIERS)} INV${1000 + i}`] })
    const open = 15200, close = books(rows, open)
    return { rows, open, close, lines: ['CIMB BANK BERHAD       CURRENT ACCOUNT STATEMENT', 'AH KOW TRADING         ACCOUNT NO 8001234567      01/03/2026 - 31/03/2026', '', 'Date        Description                                   Withdrawal     Deposits      Balance', `            OPENING BALANCE                                                         ${rm(open)}`,
      ...rows.map(r => `${two(r.d)}/03/2026  ${r.text[0].padEnd(42)} ${(r.in ? '' : rm(r.amount)).padStart(12)} ${(r.in ? rm(r.amount) : '').padStart(12)} ${rm(r.bal).padStart(12)}`), `            CLOSING BALANCE / BAKI AKHIR                                            ${rm(close)}`] }
  },
}
async function pdf(lines) {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Courier)
  for (let i = 0; i < lines.length; i += 58) { const p = doc.addPage([700, 842]); lines.slice(i, i + 58).forEach((l, n) => p.drawText(l, { x: 28, y: 805 - n * 13, size: 8, font })); p.drawText(`Page ${i / 58 + 1}`, { x: 330, y: 20, size: 7, font }) }
  return Buffer.from(await doc.save()).toString('base64')
}

// ── made-up receipts: total, date (null = not printed, and then the AI must not invent one) ──
const RECEIPTS = [
  { name: 'supermarket, cash and change', amount: 48.35, date: '2026-11-12', lines: ['LOTUSS STORES (M) SDN BHD', 'PENANG E-GATE', '12/11/2026  18:42', 'BERAS 5KG           28.90', 'SUSU 1L              7.45', 'TELUR 10             6.90', 'ROTI                 5.10', 'SUBTOTAL            48.35', 'CASH                50.00', 'CHANGE               1.65', 'TERIMA KASIH'] },
  { name: 'kopitiam without a date', amount: 23.4, date: null, lines: ['KEDAI KOPI SIN CHONG', 'TABLE 4', 'CHAR KOEY TEOW x2   16.00', 'KOPI O               2.40', 'TEH AIS x2           5.00', 'TOTAL  RM           23.40', 'THANK YOU'] },
  { name: 'service tax and rounding', amount: 106.0, date: '2026-10-05', lines: ['RESTORAN NELAYAN SDN BHD', 'INV 20815   05-10-2026 20:11', 'SIAKAP STIM         68.00', 'NASI PUTIH x4       10.00', 'KANGKUNG            18.00', 'SUBTOTAL            96.00', 'SERVICE 10%          9.60', 'ROUNDING             0.40', 'JUMLAH / TOTAL     106.00', 'VISA ****8812      106.00'] },
]
const photo = lines => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="620" height="${120 + lines.length * 44}"><rect width="100%" height="100%" fill="#f4f1ea"/><g transform="rotate(-1.5)" font-family="Courier New, monospace" font-size="26" fill="#333">${lines.map((l, i) => `<text xml:space="preserve" x="40" y="${80 + i * 44}">${l}</text>`).join('')}</g></svg>`)).blur(0.6).jpeg({ quality: 70 }).toBuffer()

// ── score ──
const key = (date, dir, amount) => `${date} ${dir} ${amount.toFixed(2)}`
/** Money in or out of this account; a transfer that names it as the source goes out */
const dirOf = (t, name) => t.type === 'income' ? 'in' : t.type === 'expense' ? 'out' : (t.to_account_name ?? '').toLowerCase().includes(name) || !t.account_name ? 'in' : 'out'
const mins = t => ((Date.now() - t) / 1000).toFixed(0)

async function known(model) {
  let right = 0, all = 0, extra = 0, tied = 0, unread = 0
  const results = await Promise.all(Object.entries(LAYOUTS).map(async ([name, build], i) => {
    seed = 7 + i * 101   // the same five statements every time
    const s = build(), t0 = Date.now(), r = await parsePDFTransaction(await pdf(s.lines), model)
    if (!r.success) return { name, fail: r.error }
    const bank = (r.accountInfo?.bank_name ?? '').split(' ')[0].toLowerCase(), left = s.rows.map(x => key(x.date, x.in ? 'in' : 'out', x.amount)), wrong = []
    for (const t of r.transactions) { const at = left.indexOf(key(t.transaction_date, dirOf(t, bank), t.amount)); if (at < 0) wrong.push(`${t.transaction_date} ${t.type} ${t.amount}`); else left.splice(at, 1) }
    return { name, n: s.rows.length, missed: left, wrong, balances: r.accountInfo?.opening_balance === s.open && r.accountInfo?.closing_balance === s.close, unread: r.transactions.filter(t => t.date_unknown).length, sec: mins(t0) }
  }))
  const shots = sharp ? await Promise.all(RECEIPTS.map(async s => ({ s, r: await parseImageTransaction((await photo(s.lines)).toString('base64'), 'image/jpeg', model) }))) : []
  console.log(`\n${model}`)
  for (const r of results) {
    if (r.fail) { console.log(`  ✖ ${r.name}: ${r.fail}`); continue }
    right += r.n - r.missed.length; all += r.n; extra += r.wrong.length; tied += r.balances; unread += r.unread
    console.log(`  ${r.missed.length || r.wrong.length ? '△' : '✔'} ${r.name}: ${r.n - r.missed.length}/${r.n} rows right${r.wrong.length ? `, ${r.wrong.length} wrong (${r.wrong.slice(0, 3).join('; ')})` : ''}${r.balances ? '' : ', balances misread'} · ${r.sec} s`)
  }
  for (const { s, r } of shots) {
    const t = r.transactions[0], ok = r.success && t.amount === s.amount && (s.date ? t.transaction_date === s.date : !!t.date_unknown)
    right += ok; all++
    console.log(`  ${ok ? '✔' : '✖'} receipt, ${s.name}: ${r.success ? `RM ${t.amount} · ${t.date_unknown ? 'date asked' : t.transaction_date}` : r.error}`)
  }
  console.log(`  = ${(100 * right / all).toFixed(1)} % of ${all} right, ${extra} wrong, opening and closing balance right on ${tied}/${results.length}, ${unread} dates asked`)
  return right / all
}

async function own(folder) {
  const files = readdirSync(folder).filter(f => /\.pdf$/i.test(f)); let tied = 0, printed = 0
  for (const f of files) {
    const r = await parsePDFTransaction(readFileSync(join(folder, f)).toString('base64')), a = r.accountInfo
    const check = a && reconcile(r.transactions.map(t => ({ ...t, account_name: t.account_name === '' ? '' : 'S', to_account_name: t.to_account_name === a.bank_name || t.account_name === '' ? 'S' : t.to_account_name })), 'S', a.opening_balance, a.closing_balance, a.account_type === 'credit_card')
    if (check) { printed++; if (Math.abs(check.diff) < 0.01) tied++ }
    console.log(`${r.success ? check ? Math.abs(check.diff) < 0.01 ? '✔' : `△ off by RM ${check.diff.toFixed(2)}` : '? no balances printed' : `✖ ${r.error}`}  ${f}  ${r.transactions.length} rows`)
  }
  console.log(`= ${tied} of ${printed} statements that print both balances add up`)
}

const args = process.argv.slice(2)
if (args[0] === '--folder') await own(args[1])
else {
  const scores = await Promise.all((args.length ? args : [DEFAULT_MODEL]).map(known))
  process.exitCode = Math.min(...scores) < 0.98 ? 1 : 0
}
