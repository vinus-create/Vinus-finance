import type { ParsedTransaction, StatementAccountInfo } from '@/lib/ai/clean'
import { linesOf, type PdfWord } from './pdf-text'

// The Touch 'n Go eWallet statement, read without AI. It is a table of real text whose columns always stand in the same
// place, and it prints the balance after every line, so what was read can be checked to the sen.
// The wallet and GO+ are one purse to the person who owns it: money sits in GO+ for the interest and every payment pulls it
// back out ("Quick Reload Payment via GO+ Balance"). Those hops are left out. What stays is what I paid, what came in, and
// the interest, one line a month.

type Row = { go: boolean; date: string; type: string; ref: string; words: string; amount: number; balance: number | null; sign: 1 | -1 }

/** Names nobody has to ask an AI about. GWP and a long number: a web shop, with a new number every time. */
const SURE: Array<[RegExp, ParsedTransaction['expense_category']]> = [[/^GWP\d{10}/, 'shopee'], [/^(PLUS|JPP)\b|\btol(l|)\b|RFID/i, 'tol'], [/^(99 ?SPEEDMART|7-?ELEVEN|FAMILYMART)/i, 'grocery'], [/^APPLE\b/i, 'subscription']]

/** Where each column ends, in points: date, status, type, reference, description, details, amount; the balance is the rest. The heading says it better. */
const ENDS = [75, 135, 225, 290, 455, 650, 745], HEADING = [/^Status/, /^Transaction/, /^Reference/, /^Description/, /^Details/, /^Amount/, /Balance$/]
const DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/
const CAME_IN = /reload|receive|refund|cash ?back|reward|promo|incentive|earning|cash ?in/i
const iso = (d: string, m: string, y: string) => `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`
const money = (s: string) => { const m = /RM\s*(-?[\d,]+\.\d{2,4})/i.exec(s); return m ? Number(m[1].replace(/,/g, '')) : null }
const cents = (n: number) => Math.round(n * 100) / 100
const sum = (list: number[]) => list.reduce((a, b) => a + b, 0)
const ACCOUNT = 'TNG eWallet'
const near = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) <= 86_400_000

function rowsOf(pages: PdfWord[][]): { rows: Row[]; unread: number } {
  const rows: Row[] = []
  let go = false, open: string[][] | null = null, unread = 0, ends = ENDS
  const column = (x: number) => { const i = ends.findIndex(e => x < e); return i < 0 ? 7 : i }
  const close = () => {
    if (!open) return
    const [date, status, type, ref, words, , amount, balance] = open
    const inGo = go || /^GO\+/i.test(type.join(' '))
    open = null
    if (!/^success/i.test(status.join(' '))) return                       // failed or reversed: no money moved
    const [, d, m, y] = DATE.exec(date[0])!, n = money(amount.join(' '))
    if (n === null) { unread++; return }
    const said = type.join(' ').replace(/([A-Z_]) (?=[A-Z_]+\b)/g, '$1').trim()   // DUITNOW_RECEI VEFROM is one word
    rows.push({ go: inGo, date: iso(d, m, y), type: said, ref: ref.join('').replace(/\s/g, ''), words: words.join(' ').replace(/\s+/g, ' ').trim(),
      amount: Math.abs(n), balance: money(balance.join(' ')), sign: CAME_IN.test(said) && !/cash ?out/i.test(said) ? 1 : -1 })
  }
  for (const page of pages) for (const line of linesOf(page)) {
    const text = line.map(w => w.str.trim()).join(' '), starts = HEADING.flatMap(re => line.find(w => re.test(w.str.trim()))?.x ?? [])
    if (starts.length === HEADING.length) ends = starts.map(x => x - 6)
    if (/GO\+ TRANSACTION|GO\+ Balance$/i.test(text) && !DATE.test(line[0].str.trim())) { close(); go = true; continue }
    if (/TNG WALLET TRANSACTION|Wallet Balance$/i.test(text)) { close(); go = false; continue }
    const cells: string[][] = Array.from({ length: 8 }, () => [])
    for (const w of line) {
      const c = column(w.x), s = w.str.trim(), glued = c === 2 ? /^(.*?\D)\s*(\d{6,}\S*)$/.exec(s) : null   // "Receive from Wallet20261104111"
      if (glued) { cells[2].push(glued[1]); cells[3].push(glued[2]) } else cells[c].push(s)
    }
    if (DATE.test(cells[0][0] ?? '')) { close(); open = cells }
    else if (cells[0].length) close()                                    // the small print at the foot of the page
    else if (open) cells.forEach((c, i) => open![i].push(...c))
  }
  close()
  return { rows, unread }
}

/** The way each line went, from how the balance moved. The kind of line only decides where the balance cannot. Oldest first. */
function inOrder(rows: Row[]): Row[] {
  const step = (from: Row | undefined, r: Row) => !from || from.balance === null || r.balance === null ? 0
    : Math.abs(from.balance + r.amount - r.balance) < 0.006 ? 1 : Math.abs(from.balance - r.amount - r.balance) < 0.006 ? -1 : 0
  const fits = (list: Row[]) => list.filter((r, i) => i > 0 && step(list[i - 1], r)).length
  const back = [...rows].reverse(), list = fits(back) > fits(rows) || (rows.length > 1 && rows[0].date > rows.at(-1)!.date) ? back : rows
  list.forEach((r, i) => { r.sign = step(list[i - 1], r) || r.sign })
  return list
}

/**
 * What wallet and GO+ held together before the first and after the last line. GO+ prints its balance only on its own lines, and the
 * quick reloads that empty it stand in the wallet's table, so for the first and last day it is worked out which came before which.
 */
function held(wallet: Row[], go: Row[], reloads: Row[]): { opening: number; closing: number } | null {
  if (!wallet.length || wallet[0].balance === null || wallet.at(-1)!.balance === null) return null
  const before = wallet[0].balance - wallet[0].sign * wallet[0].amount, after = wallet.at(-1)!.balance!
  if (!go.length || go[0].balance === null || go.at(-1)!.balance === null) return null
  const start = go[0].balance - go[0].sign * go[0].amount, end = go.at(-1)!.balance!, used = start + sum(go.map(r => r.sign * r.amount)) - end
  let best: { off: number; opening: number; closing: number } | null = null
  for (let p = 0; p === 0 || (p <= reloads.length && reloads[p - 1].date <= go[0].date); p++) {
    for (let q = reloads.length; q >= p && (q === reloads.length || reloads[q].date >= go.at(-1)!.date); q--) {
      const off = Math.abs(sum(reloads.slice(p, q).map(r => r.amount)) - used)
      if (!best || off < best.off - 0.001) best = { off, opening: before + start + sum(reloads.slice(0, p).map(r => r.amount)), closing: after + end - sum(reloads.slice(q).map(r => r.amount)) }
    }
  }
  return best && best.off < 0.5 ? best : null                              // the interest is rounded on every line
}

/** null: not a Touch 'n Go statement. */
export function readTng(pages: PdfWord[][], today: string): { transactions: ParsedTransaction[]; accountInfo: StatementAccountInfo } | null {
  const all = pages.flat().map(w => w.str).join(' ')
  if (!/TNG WALLET TRANSACTION|TNGOW\d|tngd\.my/i.test(all)) return null
  const { rows, unread } = rowsOf(pages)
  if (!rows.length) return null
  const wallet = inOrder(rows.filter(r => !r.go)), go = inOrder(rows.filter(r => r.go))
  // Every balance follows from the one before. Where they mostly do not, the page is laid out in a way this does not know
  const follows = wallet.filter((r, i) => i > 0 && Math.abs(Math.abs((r.balance ?? NaN) - (wallet[i - 1].balance ?? NaN)) - r.amount) < 0.006).length
  if (unread > rows.length * 0.02 || follows < (wallet.length - 1) * 0.8) return null

  // ── hops between the wallet and GO+ ──
  const says = (r: Row) => `${r.type} ${r.words}`
  const earned = go.filter(r => /earning|interest/i.test(says(r)))
  const hops = new Set(wallet.filter(r => /GO\+/i.test(says(r)))), reloads = [...hops].filter(r => r.sign === 1), out = new Set<Row>()
  const alone = go.filter(r => !earned.includes(r)).filter(h => {            // the same hop stands in both tables; GO+ filled from a bank stands only here
    const twin = wallet.find(w => !out.has(w) && w.sign === -h.sign && w.amount === h.amount && near(w.date, h.date) && (hops.has(w) || /cash ?(in|out)/i.test(w.type)))
    if (twin) { out.add(twin); hops.add(twin) }
    return !twin && !/wallet/i.test(h.words)
  })
  const kept = wallet.filter(w => !hops.has(w))

  // ── what is left ──
  const base = { currency: 'MYR', transaction_time: null, account_name: ACCOUNT, to_account_name: null, ledger: 'personal' as const, is_tax_deductible: false, confidence: 0.95 }
  const transactions = [...kept, ...alone].map((r): ParsedTransaction => {
    const words = r.words || r.type, text = says(r)
    const own = r.go || /^reload$|cash ?out/i.test(r.type)                  // filled from my bank, or sent back to it
    const line = { ...base, amount: r.amount, description: words, merchant_name: words, reference_number: r.ref || null, transaction_date: r.date, expense_category: null, income_category: null }
    if (own) return { ...line, description: text.trim(), type: 'transfer', ...(r.sign === 1 && { account_name: '', to_account_name: ACCOUNT }) }
    if (r.sign === 1) return { ...line, type: 'income', income_category: /refund/i.test(text) ? 'refund' : /cash ?back|reward|promo|incentive/i.test(text) ? 'cashback' : 'other_income' }
    const sure = SURE.find(([name]) => name.test(words))?.[1]
    return { ...line, type: 'expense', expense_category: sure ?? 'other_expense', ...(!sure && /duitnow qr/i.test(r.type) && r.amount <= 30 && { stall: true as const }) }
  })
  const months = new Map<string, Row[]>()
  for (const r of earned) months.set(r.date.slice(0, 7), [...months.get(r.date.slice(0, 7)) ?? [], r])
  // ponytail: half a month imported first and the whole month later books a few sen twice
  for (const [month, list] of months) {
    const amount = cents(sum(list.map(r => r.sign * r.amount)))
    if (amount > 0) transactions.push({ ...base, type: 'income', amount, income_category: 'interest', expense_category: null, merchant_name: 'GO+', description: `GO+ interest ${month}`, reference_number: `GO+ ${month}`, transaction_date: list.map(r => r.date).sort().at(-1)! })
  }
  transactions.sort((a, b) => a.transaction_date.localeCompare(b.transaction_date))

  // ── the head of the page ──
  const period = /Transaction Period\s+(\d{1,2}) ([A-Za-z]{3})[a-z]* (\d{4})\s*-\s*(\d{1,2}) ([A-Za-z]{3})[a-z]* (\d{4})/i.exec(all.replace(/\s+/g, ' '))
  const month = (m: string) => String('janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(m.toLowerCase()) / 3 + 1)
  const dates = rows.map(r => r.date).sort(), first = period ? iso(period[1], month(period[2]), period[3]) : dates[0]
  const last = [period ? iso(period[4], month(period[5]), period[6]) : dates.at(-1)!, today].sort()[0]
  const purse = held(wallet, go, reloads.filter(r => !out.has(r)))
  const moved = sum(transactions.map(t => (t.type === 'income' || t.to_account_name === ACCOUNT ? 1 : -1) * t.amount))
  const closing = purse ? cents(purse.closing) : null, opening = !purse ? null : cents(Math.abs(purse.opening + moved - purse.closing) < 0.5 ? purse.closing - moved : purse.opening)   // interest: rounded per line, no reason for a warning
  if (unread) console.warn(`[tng] ${unread} rows without a readable amount`)
  return { transactions, accountInfo: { bank_name: ACCOUNT, account_number: /Wallet ID\s+(\d{8,})/i.exec(all.replace(/\s+/g, ' '))?.[1] ?? '', account_holder: '', account_type: 'ewallet',
    opening_balance: opening, closing_balance: closing, statement_period_start: first, statement_period_end: last, statement_date: last, currency: 'MYR' } }
}
