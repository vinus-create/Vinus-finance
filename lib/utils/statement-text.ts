import type { ParsedTransaction, StatementAccountInfo } from '@/lib/ai/clean'
import { linesOf, type PdfWord } from './pdf-text'
import { COMPANY, LOAN_PAID } from './transfer-match'

// A bank statement read without AI. Every bank prints the same table: date, words, money out, money in, balance. The
// heading says which column is which, and the printed balances prove the reading: each one has to be the one before plus
// what was read since. One sen off anywhere and the answer is null: then the AI reads the file, as it always did.

type Way = 1 | -1
interface Line { date: string; amount: number; way: Way | null; balance: number | null; text: string[] }
interface Columns { out?: number; in?: number; amount?: number; other: number[]; balance?: number }
export interface Reading { transactions: ParsedTransaction[]; accountInfo: StatementAccountInfo }

const MONTHS = 'janfebmaraprmayjunjulaugsepoctnovdec', MALAY: Record<string, string> = { mac: 'mar', mei: 'may', ogo: 'aug', ogs: 'aug', okt: 'oct', dis: 'dec' }
const DAY = String.raw`(\d{1,2})\s?[/\- ]\s?(\d{1,2}|[A-Za-z]{3})[a-z]*(?:\s?[/\- ,]\s?(\d{4}|\d{2}))?(?![\d.,])`
const MONEY = /^(?:RM\s?)?-?(\d{1,3}(?:,\d{3})*|\d+)?\.\d{2}\s?(?:[+-]|CR|DR)?$/i
const OPENING = /(beginning|opening|previous|last statement|b\/?f\b|brought forward|from (last|previous) statement|baki (awal|permulaan|lepas|terdahulu|dahulu))/i
const CLOSING = /(closing|ending|new|current|statement|outstanding|total|c\/?f\b|carried forward|penutup|akhir|semasa|baru|terkini|jumlah)/i
const BALANCE = /balance|baki|結存|结存|結單存餘/i
const NOT_A_ROW = /\b(total|sub ?total|jumlah|minimum|credit limit|had kredit|balance|baki)\b/i
const cents = (n: number) => Math.round(n * 100)
const middle = (w: PdfWord) => w.x + w.w / 2
const isMoney = (w: PdfWord) => MONEY.test(w.str.trim())
const value = (s: string) => Number(s.replace(/[^\d.]/g, ''))

function day(d: string, m: string, y: string | undefined, until: string): string | null {
  const i = /\d/.test(m) ? Number(m) : (MONTHS.indexOf(MALAY[m.toLowerCase()] ?? m.toLowerCase()) / 3 + 1)
  if (!Number.isInteger(i) || i < 1 || i > 12 || Number(d) < 1 || Number(d) > 31) return null
  const on = (year: number) => `${year}-${String(i).padStart(2, '0')}-${d.padStart(2, '0')}`
  if (y) return on(Number(y.length === 2 ? `20${y}` : y))
  const year = Number(until.slice(0, 4))
  return on(year) > until ? on(year - 1) : on(year)                         // December on a statement of January
}

/** "31/12/2026", "1-12-26", "3 Dec 2026"; without a year: the last such day before `until`. */
export function readDay(text: string, until: string): string | null {
  const m = new RegExp(`^${DAY}`).exec(text.trim())
  return m ? day(m[1], m[2], m[3], until) : null
}

/** Which column is which, from the line that names them. */
function heading(line: PdfWord[]): Columns | null {
  const text = line.map(w => w.str).join(' ')
  if (!/\b(date|tarikh)\b/i.test(text) || line.some(isMoney)) return null
  const cols: Columns = { other: [] }
  for (const w of line) {
    const s = w.str, x = middle(w)
    if (/^(baki|balance|statement balance)/i.test(s)) cols.balance = x
    else if (/^(debit|withdrawal|pengeluaran|money out)/i.test(s)) cols.out = x
    else if (/^(credit|kredit|deposit|simpanan|money in)/i.test(s)) cols.in = x
    else if (/amount|amaun|jumlah/i.test(s)) cols.amount = x
    else if (/^(tax|cukai|cheque|cek)/i.test(s)) cols.other.push(x)
  }
  return (cols.out && cols.in) || cols.amount ? cols : null
}

function readLines(pages: PdfWord[][], until: string) {
  const rows: Line[] = [], openings: number[] = [], closings: number[] = []
  let cols: Columns | null = null, words = 0                                 // words: where the descriptions start
  for (const page of pages) {
    let table = false, last: PdfWord | null = null
    for (const line of linesOf(page)) {
      const head = heading(line)
      if (head) { cols ??= head; table = true; last = null; continue }
      const text = line.map(w => w.str.trim()).join(' '), money = line.filter(isMoney)
      if (BALANCE.test(text) && money.length) {
        const n = value(money.at(-1)!.str) * (/-$|DR$/i.test(money.at(-1)!.str.trim()) ? -1 : 1)
        if (OPENING.test(text)) openings.push(n); else if (CLOSING.test(text)) { closings.push(n); table = false }
        last = null; continue                                                // "carried forward" may stand in the middle of a row
      }
      if (!cols) continue
      const at = (w: PdfWord) => (['out', 'in', 'amount', 'balance'] as const).filter(k => cols![k] !== undefined).map(k => [k as string, Math.abs(cols![k]! - middle(w))] as const)
        .concat(cols!.other.map(x => ['other', Math.abs(x - middle(w))] as const)).sort((a, b) => a[1] - b[1])[0]
      const dated = new RegExp(`^${DAY}`).exec(text), second = dated && new RegExp(`^${DAY}`).exec(text.slice(dated[0].length).trim())
      const date = dated && [dated, second].flatMap(d => d ? day(d[1], d[2], d[3], until) ?? [] : []).sort()[0]
      const amount = money.find(w => ['out', 'in', 'amount'].includes(at(w)[0]) && at(w)[1] < 45), balance = money.find(w => w !== amount && at(w)[0] === 'balance')
      if (amount && (date || (table && rows.length > 0 && !NOT_A_ROW.test(text)))) {
        const skip = date ? dated![0].length + (second ? text.slice(dated![0].length).indexOf(second[0]) + second[0].length : 0) : 0
        const said = line.filter(w => !isMoney(w)).map(w => w.str.trim()).join(' ').slice(skip).trim(), s = amount.str.trim(), col = at(amount)[0]
        rows.push({ date: date ?? rows.at(-1)!.date, amount: value(s), way: /(\+|CR)$/i.test(s) ? 1 : /(-|DR)$/i.test(s) || /^-/.test(s) ? -1 : col === 'in' ? 1 : col === 'out' ? -1 : null,
          balance: balance ? value(balance.str) * (/(-|DR)$/i.test(balance.str.trim()) ? -1 : 1) : null, text: said ? [said] : [] })
        const start = line.find(w => !isMoney(w) && !new RegExp(`^${DAY}$`).test(w.str.trim()))
        if (start && start.str.trim() !== text.slice(0, start.str.trim().length)) words = start.x
        table = true; last = line[0]
      } else if (table && rows.length && !money.length && !dated && /[A-Za-z0-9]/.test(text) && line[0].x > (words || 60) - 25 && line[0].x < (words || 60) + 25 && line.at(-1)!.x < Math.min(...[cols.out, cols.in, cols.amount].filter(x => x !== undefined)) && (!last || line[0].y - last.y < 20)) {
        rows.at(-1)!.text.push(text); last = line[0]                         // the rest of the words
      } else if (last) { table = false; last = null }                        // the small print starts
    }
  }
  return { rows, openings, closings, card: !cols?.balance }
}

/** Every printed balance has to follow from the one before. Fills in what the columns did not say. null: something was misread. */
function prove(rows: Line[], opening: number): number | null {
  let have = cents(opening), since: Line[] = []
  for (const r of rows) {
    since.push(r)
    if (r.balance === null) continue
    const open = since.filter(x => x.way === null), known = since.reduce((s, x) => s + (x.way ?? 0) * cents(x.amount), 0), left = cents(r.balance) - have - known
    if (open.length === 1 && Math.abs(left) === cents(open[0].amount)) open[0].way = left > 0 ? 1 : -1
    else if (open.length || left !== 0) return null
    have = cents(r.balance); since = []
  }
  return since.some(x => x.way === null) ? null : (have + since.reduce((s, x) => s + x.way! * cents(x.amount), 0)) / 100
}

// ─── Words ────────────────────────────────────────────────────

const KIND = /^(TSFR FUND|TRANSFER (TO|FR)|INTER-?BANK PAYMENT|DUITNOW|(DR|CR|DEP)-ECP|I-?PYMT|I-?PAYMENT|HLCONNECT|INSTANT TRANSFER|FUND TRANSFER|FPX|CREDIT INTEREST|DEBIT CARD|SALE DEBIT|PAYMENT (VIA|FR)|CIT INTERBANK|DIRECT DEBIT|PAYNET|QR PAYMENT|INTERBANK GIRO|IBG|MYDEBIT|CASH DEPOSIT|LOAN PYMT)/i
/** What the bank does itself has no other side */
const NOBODY = /^(ATM\S* FEE|ATM W|CASH (WDL|WITHDRAWAL)|INT CR|CREDIT INTEREST|(\S+ )?(SERVICE|BANK|ANNUAL|COMMITMENT) (FEE|CHARGE)S?|CAJ |STAMP DUTY)/i
const isRef = (s: string) => /^(?=\S*\d)[A-Z0-9_-]{10,}( W| F)?$/.test(s) || /^FPX - /.test(s) || /^[A-Z]{3}\d{4}$/.test(s) || /^\d+( FPX.*)?$/.test(s)
/** The line that names the other side, and the bank's own number for the payment. */
function understand(text: string[]) {
  const all = text.join(' '), first = (text[0] ?? '').replace(KIND, '').replace(/^(\s*(TO|FROM|FR|INTO)?\s*(A\/C|ACCOUNT)|\s*(TRSF|QR|TRANSFER)\b|\s*(CR|DR)\b|-?ATM\/EFT|\s*\d{5,}\b|\s*P2P)*/gi, '').trim()
  const score = (s: string) => (COMPANY.test(s) ? 4 : 0) + (s === s.toUpperCase() ? 2 : 0) + (/\S\s+\S/.test(s) ? 1 : 0) - (KIND.test(s) ? 6 : 0) - (/^(fund transfer|loan|payment|rental|home loan|house loan|monthly|interest)\b/i.test(s) ? 2 : 0)
  // "7000000001/90010 TAN AH KOW", "MARKET PAY SDN BHD UOB", "EVERGREEN ASSET MGMT BHD HSB 100001": the name without what the bank hangs on it
  const names = [first, ...text.slice(1)].filter(s => !isRef(s)).map(s => s.replace(/\s*\*$/, '').replace(/^(?=\S*\d)[\dX/-]{6,}\s+/, '').replace(/^CIT /, '')
    .replace(/^(.*?\b(?:SDN\.? ?BHD|BERHAD|BHD)\b\.?).*$/, '$1').replace(/\s+[A-Z]{0,3}\d{5,}.*$/, '').replace(/\s+FUND TRANSFER$/i, '').trim()).filter(s => /[A-Za-z]{3}/.test(s) && !/^(TO LOAN|(online|fund|instant) (transfer|banking)$)/i.test(s))
  const name = names.sort((a, b) => score(b) - score(a))[0] ?? null
  const numbers = all.split(/\s+/).filter(s => /^(?=\S*\d)[A-Z0-9-]{8,}$/.test(s) && !/^\d+[Xx]+$/.test(s))
  return { merchant: name && score(name) > -3 && !NOBODY.test(text[0] ?? '') ? name : null, reference: numbers.sort((a, b) => b.length - a.length)[0] ?? /\b\d{5,}\b/.exec(text[0] ?? '')?.[0] ?? null }
}

const BANKS: Array<[RegExp, string]> = [[/maybank islamic/i, 'Maybank Islamic'], [/maybank/i, 'Maybank'], [/cimb/i, 'CIMB Bank'], [/hong leong|hlb/i, 'Hong Leong Bank'], [/united overseas|\buob\b/i, 'UOB'], [/\bhsbc\b/i, 'HSBC'],
  [/\brhb\b/i, 'RHB'], [/ambank/i, 'AmBank'], [/bank islam/i, 'Bank Islam'], [/ocbc/i, 'OCBC'], [/standard chartered/i, 'Standard Chartered'], [/alliance bank/i, 'Alliance Bank'], [/public (islamic )?bank/i, 'Public Bank']]

/**
 * null: the file is not a table this can read, or the sums do not come out. Then the AI has to.
 * mine: the last four digits of my own accounts, so that the right number on the page is recognised.
 */
export function readStatementText(pages: PdfWord[][], today: string, mine: string[] = []): Reading | null {
  const top = linesOf(pages[0] ?? []), table = top.findIndex(heading), head = top.slice(0, table > 0 ? table : 45).map(l => l.map(w => w.str.trim()).join(' ')).join('\n')
  // ── which day is the statement of ──
  const dates = [...head.matchAll(new RegExp(DAY, 'g'))].flatMap(m => m[3] ? day(m[1], m[2], m[3], today) ?? [] : []).filter(d => d <= today && d > '2000')
  const label = /(statement date|tarikh penyata|結單日期)/i.exec(head), after = label && [...head.slice(label.index).matchAll(new RegExp(DAY, 'g'))].flatMap(m => m[3] ? day(m[1], m[2], m[3], today) ?? [] : [])[0]
  const until = after && after <= today ? after : dates.sort().at(-1)
  if (!until) return null
  const { rows, openings, closings, card } = readLines(pages, until)
  if (!rows.length || !openings.length || rows.some(r => !(r.amount > 0) || r.date > until)) return null

  let opening = openings[0], closing: number | null
  if (card) {
    // a card prints what is owed: every line adds to it, unless it says CR. No balance per line, so the total has to fit
    for (const r of rows) r.way = r.way === 1 ? 1 : -1
    const owed = rows.reduce((s, r) => s - r.way! * cents(r.amount), 0), pair = openings.flatMap(o => closings.filter(c => cents(o) + owed === cents(c)).map(c => [o, c]))[0]
    if (!pair) return null
    ;[opening, closing] = pair
  } else {
    closing = prove(rows, opening)
    if (closing === null) return null
    if (closings.length && !closings.some(c => cents(c) === cents(closing!))) return null
  }

  const numbers = [...head.matchAll(/\b\d[\d-]{7,18}\d\b/g)].map(m => m[0]).filter(s => s.replace(/\D/g, '').length >= 8 && !new RegExp(`^${DAY}$`).test(s))
  const bank = BANKS.find(([re]) => re.test(head)) ?? (/PB Signature|PBB0233/.test(pages.flat().map(w => w.str).join(' ')) ? [/./, 'Public Bank'] : null)   // it prints its name as a picture
  if (!bank && !numbers.some(n => mine.includes(n.replace(/\D/g, '').slice(-4)))) return null
  const transactions = rows.map((r): ParsedTransaction => {
    const { merchant, reference } = understand(r.text)
    const all = r.text.join(' '), cash = r.way === -1 && /^(ATM W|CASH (WDL|WITHDRAWAL))/i.test(all)      // from the bank into my pocket: not spent yet
    return { type: r.way === 1 ? 'income' : cash ? 'transfer' : 'expense', amount: r.amount, currency: 'MYR',
      expense_category: r.way === 1 || cash ? null : LOAN_PAID.test(all) ? 'loan_repayment' : 'other_expense',
      income_category: r.way !== 1 ? null : /\b(int cr|credit interest|interest paid|interest earned|profit paid|hibah|faedah)\b/i.test(all) ? 'interest' : /\brefund|revers/i.test(all) ? 'refund' : /cash ?back|rebate/i.test(all) ? 'cashback' : 'other_income',
      description: [...new Set(r.text)].join(' ').replace(/\s+/g, ' ').slice(0, 120), merchant_name: merchant, reference_number: reference?.slice(0, 64) ?? null, transaction_date: r.date, transaction_time: null,
      account_name: String(bank?.[1] ?? ''), to_account_name: null, ledger: 'personal', is_tax_deductible: false, confidence: 0.95 }
  })
  return { transactions, accountInfo: { bank_name: String(bank?.[1] ?? ''), account_number: numbers.find(n => mine.includes(n.replace(/\D/g, '').slice(-4))) ?? numbers[0] ?? '', account_holder: '', account_type: card ? 'credit_card' : 'bank',
    opening_balance: opening, closing_balance: closing, statement_period_start: rows.map(r => r.date).sort()[0], statement_period_end: until, statement_date: until, currency: 'MYR' } }
}
