import { inflateRawSync } from 'node:zlib'
import { readDate, type ParsedTransaction } from '@/lib/ai/clean'
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES } from '@/lib/constants/categories'
import { getCategoryLabel } from './category-i18n'
import { readDay } from './statement-text'

// The Excel template, or any table with a date, words and amounts that a bank lets me download (.xlsx or .csv), read without AI.

const MAX = 20_000_000                                                          // unpacked; a year of rows is far below 1 MB
const plain = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(x?)([0-9a-f]+);/gi, (_, x, n) => String.fromCodePoint(parseInt(n, x ? 16 : 10))).replace(/&amp;/g, '&')

/** The files inside a .xlsx, as texts. */
function unzip(data: Buffer): (name: string) => string | null {
  const end = data.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]))
  if (end < 0) throw new Error('not a zip')
  const found = new Map<string, { at: number; size: number; method: number }>()
  for (let i = 0, p = data.readUInt32LE(end + 16); i < data.readUInt16LE(end + 10); i++) {
    const length = data.readUInt16LE(p + 28)
    found.set(data.toString('utf8', p + 46, p + 46 + length).replace(/^\//, ''), { at: data.readUInt32LE(p + 42), size: data.readUInt32LE(p + 20), method: data.readUInt16LE(p + 10) })
    p += 46 + length + data.readUInt16LE(p + 30) + data.readUInt16LE(p + 32)
  }
  return name => {
    const f = found.get(name)
    if (!f) return null
    const from = f.at + 30 + data.readUInt16LE(f.at + 26) + data.readUInt16LE(f.at + 28), raw = data.subarray(from, from + f.size)
    return (f.method === 0 ? raw : inflateRawSync(raw, { maxOutputLength: MAX })).toString('utf8')
  }
}

const texts = (part: string) => plain([...part.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)].map(m => m[1]).join(''))
function xlsxRows(data: Buffer): string[][] {
  const file = unzip(data), book = file('xl/workbook.xml') ?? '', rels = file('xl/_rels/workbook.xml.rels') ?? ''
  const id = /<(?:\w+:)?sheet\s[^>]*?\br:id="([^"]+)"/.exec(book)?.[1], rel = [...rels.matchAll(/<Relationship\s[^>]*>/g)].map(m => m[0]).find(r => r.includes(`Id="${id}"`))
  const target = rel && /Target="([^"]+)"/.exec(rel)?.[1], sheet = file(target ? target.startsWith('/') ? target.slice(1) : `xl/${target}` : 'xl/worksheets/sheet1.xml') ?? ''
  const shared = [...(file('xl/sharedStrings.xml') ?? '').matchAll(/<(?:\w+:)?si>([\s\S]*?)<\/(?:\w+:)?si>/g)].map(m => texts(m[1]))
  return [...sheet.matchAll(/<(?:\w+:)?row\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g)].map(row => {
    const cells: string[] = []
    for (const c of (row[1] ?? '').matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
      const at = /\br="([A-Z]+)\d+"/.exec(c[1])?.[1], x = at ? [...at].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0) - 1 : cells.length
      if (x > 200) continue
      const type = /\bt="(\w+)"/.exec(c[1])?.[1], v = /<(?:\w+:)?v>([\s\S]*?)<\/(?:\w+:)?v>/.exec(c[2] ?? '')?.[1] ?? ''
      cells[x] = (type === 's' ? shared[Number(v)] ?? '' : type === 'inlineStr' ? texts(c[2] ?? '') : plain(v)).trim()
    }
    return Array.from(cells, v => v ?? '')
  })
}

function csvRows(data: Buffer): string[][] {
  let text: string
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(data) } catch { text = new TextDecoder('gb18030').decode(data) }      // Excel in Chinese saves its own way
  const line = text.slice(0, 2000), sep = [',', ';', '\t'].sort((a, b) => line.split(b).length - line.split(a).length)[0]
  const rows: string[][] = [[]]
  let cell = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += c; i++ } else quoted = false }
    else if (c === '"' && !cell) quoted = true
    else if (c === sep || c === '\n') { rows.at(-1)!.push(cell.trim()); cell = ''; if (c === '\n') rows.push([]) }
    else cell += c
  }
  rows.at(-1)!.push(cell.trim())
  return rows
}

const COLUMNS: Array<[string, RegExp]> = [                                      // the first that fits; "Transaction Date" is a date, "Transaction Description" is not
  ['ref', /参考|參考|reference|rujukan|\bref\b/i], ['date', /日期|\bdate\b|tarikh/i], ['other', /另一个|other account|akaun lain|to account/i], ['account', /户口|帳戶|账户|\baccount\b|akaun/i],
  ['book', /个人或生意|personal or|peribadi atau|\bbook\b/i], ['category', /分类|分類|category|kategori/i], ['balance', /余额|結餘|balance|baki/i],
  ['out', /^出|支出|\bout\b|debit|withdraw|keluar/i], ['in', /^进|收入|\bin\b|credit|deposit|kredit|masuk/i], ['amount', /金额|金額|amount|jumlah/i], ['words', /说明|說明|description|details|particular|butir|keterangan|merchant/i],
]
export interface SheetReading { rows: ParsedTransaction[]; /** lines with a date or an amount that says nothing, as Excel numbers them */ bad: number[]; /** names that are no account of mine */ unknown: string[]; noAccount: boolean }

/** null: there is no table with dates and amounts in it. */
export function readSheet(data: Buffer, opt: { today: string; account: (name: string) => string | null; custom: Array<{ slug: string; label: string; kind: string }>; isBusiness: (account: string) => boolean }): SheetReading | null {
  let table: string[][]
  try { table = data[0] === 0x50 && data[1] === 0x4b ? xlsxRows(data) : csvRows(data) } catch (e) { console.warn('[sheet]', e instanceof Error ? e.message : e); return null }
  let at: Record<string, number> = {}
  const top = table.slice(0, 40).findIndex(r => {
    at = {}
    r.forEach((h, x) => { const name = h && h.length < 60 ? COLUMNS.find(([, re]) => re.test(h))?.[0] : undefined; if (name) at[name] ??= x })
    return 'date' in at && (('out' in at && 'in' in at) || 'amount' in at)
  })
  if (top < 0) return null

  const slug = (type: 'expense' | 'income') => new Map([...(type === 'expense' ? EXPENSE_CATEGORIES : INCOME_CATEGORIES).flatMap(c => [c.value, ...(['zh', 'en', 'ms'] as const).map(l => getCategoryLabel(c.value, type, l))].map(n => [n.toLowerCase(), c.value as string] as const)),
    ...opt.custom.filter(c => c.kind === type).map(c => [c.label.toLowerCase(), c.slug] as const)])
  const slugs = { expense: slug('expense'), income: slug('income') }
  const day = (s: string) => /^\d{5}(\.\d+)?$/.test(s) ? new Date((Math.floor(Number(s)) - 25569) * 86_400_000).toISOString().slice(0, 10) : readDate(s) ?? readDay(s, opt.today)
  const money = (s: string | undefined) => { const t = (s ?? '').replace(/^\((.*)\)$/, '-$1').replace(/rm|myr|[\s,]/gi, ''); return t === '' || t === '-' ? 0 : /^[+-]?\d+(\.\d+)?$/.test(t) ? Math.round(Number(t) * 100) / 100 : NaN }

  const out: SheetReading = { rows: [], bad: [], unknown: [], noAccount: false }
  let date = '', account = ''
  table.slice(top + 1).forEach((r, i) => {
    const get = (k: string) => (k in at ? r[at[k]] ?? '' : '').trim(), known = (name: string) => { const a = opt.account(name); if (!a && !out.unknown.includes(name)) out.unknown.push(name); return a ?? '' }
    if (!r.some(Boolean)) return
    const said = money(get('amount')), gone = 'out' in at ? Math.abs(money(get('out'))) : said < 0 ? -said : 0, came = 'in' in at ? Math.abs(money(get('in'))) : said > 0 ? said : 0
    if (gone === 0 && came === 0 && (!get('words') || !get('date') || /balance|baki|余额/i.test(get('words')))) return      // a heading, a total or an opening balance between the rows
    if (get('date')) date = day(get('date')) ?? ''
    if (get('account')) account = known(get('account'))
    if (!(gone >= 0 && came >= 0) || (gone > 0) === (came > 0) || !date || date > opt.today) { out.bad.push(top + i + 2); return }
    if (!account && !get('account')) out.noAccount = true
    const spent = gone > 0, other = get('other') ? known(get('other')) : '', type = other ? 'transfer' : spent ? 'expense' : 'income', words = get('words')
    const category = type === 'transfer' ? null : slugs[type].get(get('category').toLowerCase()) ?? (type === 'expense' ? 'other_expense' : 'other_income')
    const book = get('book') ? /生意|business|perniagaan|bisnes/i.test(get('book')) : opt.isBusiness(account)
    out.rows.push({ type, amount: gone || came, currency: 'MYR', expense_category: (type === 'expense' ? category : null) as ParsedTransaction['expense_category'], income_category: (type === 'income' ? category : null) as ParsedTransaction['income_category'],
      description: words.slice(0, 120), merchant_name: words.slice(0, 120) || null, reference_number: get('ref').slice(0, 64) || null, transaction_date: date, transaction_time: null,
      account_name: other && !spent ? other : account, to_account_name: !other ? null : spent ? other : account, ledger: book ? 'business' : 'personal', is_tax_deductible: false, confidence: 1 })
  })
  return out
}
