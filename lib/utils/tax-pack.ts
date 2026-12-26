import { DATE_LOCALE, monthName, type LangCode } from '@/lib/i18n'
import type { Say } from '@/lib/i18n/say'
import { EXPENSE_TO_RELIEF } from '@/lib/constants/tax-relief-map'
import type { ExpenseCategory } from '@/lib/types/app.types'
import { toCsv, transactionsCsv } from './csv'
import { addUp, costNames, COST_LINES, type Pnl } from './pnl'
import { mergeReliefs, reliefsFromTxns } from './tax-auto'
import { countedReliefs, RELIEF_MAP } from './tax-calc'
import { getReliefI18n } from './tax-relief-i18n'

// One year for the tax agent, or for the seven years LHDN may ask: a page to read or print, the lists behind it for
// Excel, and the receipt photos. This file makes the texts and names the photos; components/tax/TaxPack.tsx zips them. Pure.

export interface PackRow {
  id: string; type: string; amount: number | string; currency: string | null; transaction_date: string
  merchant_name: string | null; description: string | null; expense_category: string | null; ledger: string | null
  is_tax_deductible: boolean; tax_relief_id: string | null; receipt_url: string | null
}
export interface PackInput {
  year: number; lang: LangCode; L: Say; today: string
  person: { name: string | null; taxNumber: string | null; form: string; company: string | null; ssm: string | null }
  rows: PackRow[]
  saved: Parameters<typeof mergeReliefs>[0]
  paid: Array<{ payment_type: string | null; installment: number; amount: number | string; payment_date: string | null }>
  months: Pnl[]
  /** per month: what the owner took out of the business, less what was put back */
  drawings: number[]
}
export interface TaxPack { files: Array<{ name: string; text: string }>; photos: Array<{ name: string; path: string }>; missing: number }

// Names come from bank lines and photos of paper, so nothing goes into the page unescaped
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
const money = (n: number) => `${n < 0 ? '−' : ''}${Math.abs(n).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const table = (head: string[], rows: Array<Array<string | number>>, foot?: Array<string | number>) => {
  const right = head.map((_, i) => rows.some(r => typeof r[i] === 'number'))
  const tr = (cells: Array<string | number>, tag: string) => `<tr>${cells.map((c, i) => `<${tag}${right[i] ? ' class="n"' : ''}>${typeof c === 'number' ? money(c) : c}</${tag}>`).join('')}</tr>`
  return `<div><table><thead>${tr(head.map(esc), 'th')}</thead><tbody>${rows.map(r => tr(r, 'td')).join('\n')}</tbody>${foot ? `<tfoot>${tr(foot, 'td')}</tfoot>` : ''}</table></div>`
}
const nameOf = (r: PackRow) => r.merchant_name || r.description || ''
const fileSafe = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).trim()

export function taxPack({ year, lang, L, today, person, rows, saved, paid, months, drawings }: PackInput): TaxPack {
  const claim = rows.filter(r => r.type === 'expense' && r.ledger !== 'business' && (r.is_tax_deductible || r.tax_relief_id))
  const reliefOf = (r: PackRow) => EXPENSE_TO_RELIEF[r.expense_category as ExpenseCategory]

  const photo = new Map<string, string>(), taken = new Map<string, number>()
  for (const r of rows) {
    if (!r.receipt_url || (r.ledger !== 'business' && !claim.includes(r))) continue
    const base = `receipts/${r.ledger === 'business' ? 'business' : 'tax-relief'}/${`${r.transaction_date} RM${Number(r.amount).toFixed(2)} ${fileSafe(nameOf(r))}`.trim()}`
    const n = (taken.get(base) ?? 0) + 1
    taken.set(base, n)
    photo.set(r.id, `${base}${n > 1 ? ` (${n})` : ''}.jpg`)
  }
  const link = (r: PackRow) => photo.has(r.id) ? `<a href="${photo.get(r.id)!.split('/').map(encodeURIComponent).join('/')}">${esc(L('单据'))}</a>` : `<span class="no">${esc(L('没有单据'))}</span>`

  const { auto, maybe } = reliefsFromTxns(rows)
  const reliefs = mergeReliefs(saved, auto), counted = countedReliefs(reliefs)
  const typed = new Set(reliefs.filter(r => r.manual > 0).map(r => r.category))
  const label = (category: string, l: LangCode = lang) => getReliefI18n(category, l).label
  const both = (category: string) => esc(label(category)) + (lang === 'en' ? '' : `<small>${esc(label(category, 'en'))}</small>`)
  const reliefTable = table([L('减免项目'), L('付了'), L('最多可以报'), L('算到')],
    reliefs.map(r => [both(r.category), r.claimed_amount, RELIEF_MAP[r.category]?.cap ?? '—', r.category === 'zakat_fitrah' ? esc(L('直接扣税')) : counted.get(r.category) ?? 0]),
    [esc(L('合计')), '', '', [...counted.values()].reduce((s, n) => s + n, 0)])
  const look = Object.entries(maybe).filter(([c]) => !typed.has(c))

  const year12 = addUp(months), names = costNames(L), business = year12.rows > 0
  const month = (i: number) => monthName(lang, `${year}-${String(i + 1).padStart(2, '0')}`)
  const costs = (p: Pnl) => COST_LINES.reduce((s, l) => s + p.costs[l], 0)
  const bookRow = (name: string, p: Pnl): Array<string | number> => [esc(name) + (p.estimated ? ' *' : ''), p.revenue, p.stock, p.gross, costs(p), p.net]

  const taxPaid = paid.filter(p => Number(p.amount) > 0)
  const title = L('报税资料 {year}', { year })
  const facts: Array<[string, string | null]> = [[L('名字'), person.name], [L('税务编号'), person.taxNumber], [L('表格'), person.form], [L('生意'), business ? [person.company, person.ssm].filter(Boolean).join(' · ') : null],
    [L('整理日期'), new Date(`${today}T00:00:00`).toLocaleDateString(DATE_LOCALE[lang], { day: 'numeric', month: 'long', year: 'numeric' })]]

  const html = `<!doctype html>
<html lang="${{ zh: 'zh-CN', en: 'en', ms: 'ms' }[lang]}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title>
<style>
body{font:14px/1.5 system-ui,"Microsoft YaHei",sans-serif;color:#111;max-width:760px;margin:0 auto;padding:24px 16px}
h1{font-size:24px;margin:0 0 8px}h2{font-size:16px;margin:28px 0 8px;border-bottom:2px solid #047857;padding-bottom:4px}
div{overflow-x:auto}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:6px 8px 6px 0;border-bottom:1px solid #ddd;vertical-align:top}
th{font-size:12px;color:#555}.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}tfoot td{font-weight:700;border-top:2px solid #111;border-bottom:0}
small{display:block;color:#666}.no{color:#b91c1c}.note{color:#555;font-size:12px}dl{display:grid;grid-template-columns:auto 1fr;gap:2px 16px;margin:0}dt{color:#555}dd{margin:0}
@media(max-width:520px){body{font-size:12px}td,th{padding-right:6px}}
@media print{body{padding:0;max-width:none}tr{break-inside:avoid}h2{break-after:avoid}}
</style></head><body>
<h1>${esc(title)}</h1>
<dl>${facts.filter(f => f[1]).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>

<h2>${esc(L('个人减免'))}</h2>
${reliefs.length ? reliefTable : `<p>${esc(L('这一年还没有减免记录'))}</p>`}
${reliefs.some(r => r.category === 'individual_self') ? '' : `<p class="note">${esc(L('每个人另外都有 RM 9,000 的个人减免。'))}</p>`}
${look.length ? `<h2>${esc(L('可能也能报税'))}</h2>\n${table([L('减免项目'), L('笔数'), L('付了')], look.map(([c, s]) => [both(c), String(s.count), s.amount]))}\n<p class="note">${esc(L('这些没有算进上面的合计，要先看条件。'))}</p>` : ''}
${taxPaid.length ? `<h2>${esc(L('已经缴的税'))}</h2>\n${table([L('种类'), L('第几期'), L('日期'), L('付了')], taxPaid.map(p => [esc((p.payment_type ?? '').toUpperCase()), String(p.installment), esc(p.payment_date ?? '—'), Number(p.amount)]), [esc(L('合计')), '', '', taxPaid.reduce((s, p) => s + Number(p.amount), 0)])}` : ''}
${business ? `<h2>${esc(L('生意损益'))}</h2>
${table([L('月份'), L('收入'), L('进货'), L('毛利'), L('费用'), L('净利')], months.flatMap((p, i) => p.rows ? [bookRow(month(i), p)] : []), bookRow(L('全年'), year12))}
${table([L('全年费用'), ''], COST_LINES.filter(l => year12.costs[l] !== 0).map(l => [esc(names[l]), year12.costs[l]]))}
${year12.estimated ? `<p class="note">* ${esc(L('这个月还没有公司户口的对账单：进货是估算，其他费用不齐。'))}</p>` : ''}
<p class="note">${esc(L('进货在付款时就算成本，没有盘点存货。所得税、还贷款和借来的钱不在里面。'))}</p>` : ''}
<h2>${esc(L('减免的每一笔'))}</h2>
${claim.length ? table([L('日期'), L('商家'), L('减免项目'), L('付了'), L('单据')], claim.map(r => [esc(r.transaction_date), esc(nameOf(r)), reliefOf(r) ? esc(label(reliefOf(r)!.relief)) : '—', Number(r.amount), link(r)])) : '<p>—</p>'}
<p class="note">${esc(L('由 Vinus Finance 照你导入的资料整理，不是报税表。请先核对再报税；单据和这份资料要留 7 年。'))}</p>
</body></html>`

  const costEn = { fees: 'Platform fees', ads: 'Advertising', shipping: 'Shipping', adjust: 'Platform refunds and adjustments', staff: 'Staff', premises: 'Rent and utilities', professional: 'Professional fees', software: 'Software', other: 'Other' } satisfies Record<typeof COST_LINES[number], string>
  const across = (name: string, f: (p: Pnl) => number) => [name, ...months.map(f), f(year12)]
  const files = [
    { name: '1-summary.html', text: html },
    { name: '2-tax-reliefs.csv', text: toCsv([['Date', 'Merchant', 'Description', 'Amount', 'Currency', 'Category', 'Relief', 'Status', 'Receipt'],
      ...claim.map(r => [r.transaction_date, r.merchant_name, r.description, Number(r.amount), r.currency, r.expense_category, reliefOf(r) ? label(reliefOf(r)!.relief, 'en') : '', reliefOf(r)?.mode === 'auto' ? 'counted' : 'to check', photo.get(r.id) ?? '']),
      ...reliefs.filter(r => r.manual > 0).map(r => ['', '', 'Typed in by hand', r.manual, 'MYR', '', label(r.category, 'en'), 'counted', ''])]) },
    ...(business ? [{ name: '3-business-profit.csv', text: toCsv([['MYR', ...months.map((_, i) => `${year}-${String(i + 1).padStart(2, '0')}`), 'Year'],
      across('Sales', p => p.revenue), across('Stock', p => -p.stock), across('Gross profit', p => p.gross), ...COST_LINES.map(l => across(costEn[l], p => -p.costs[l])), across('Net profit', p => p.net),
      ['Estimated (no bank statement yet)', ...months.map(p => p.estimated ? 'yes' : ''), ''],
      across('Not in the profit: income tax', p => -p.outside.tax), across('Not in the profit: loans paid back', p => -p.outside.loan), across('Not in the profit: loans received', p => p.outside.borrowed),
      ['Not in the profit: owner\'s drawings (net)', ...drawings.map(n => -n), -drawings.reduce((a, b) => a + b, 0)]]) }] : []),
    { name: '4-all-transactions.csv', text: transactionsCsv(rows as unknown as Array<Record<string, unknown>>) },
  ]
  return { files, photos: rows.flatMap(r => photo.has(r.id) ? [{ name: photo.get(r.id)!, path: r.receipt_url! }] : []), missing: claim.filter(r => !photo.has(r.id)).length }
}
