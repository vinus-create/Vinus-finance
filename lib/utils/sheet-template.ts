import { EXPENSE_CATEGORIES, INCOME_CATEGORIES } from '@/lib/constants/categories'
import { getCategoryLabel } from './category-i18n'
import { zip } from './zip'
import type { LangCode } from '@/lib/i18n'
import type { Say } from '@/lib/i18n/say'

// An Excel file to fill in by hand or paste into, for everything without a PDF the computer can read. sheet-read.ts reads it back, without AI.

type Cell = string | number | { date: string }
const ROWS = 2000
const xml = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const col = (n: number) => String.fromCharCode(65 + n)
const serial = (day: string) => Date.parse(day) / 86_400_000 + 25569          // Excel counts days from 1900
const HEADER = 1, DATE = 2, MONEY = 3                                          // cellXfs in styles.xml

const cellXml = (v: Cell, at: string, header: boolean) => typeof v === 'object' ? `<c r="${at}" s="${DATE}"><v>${serial(v.date)}</v></c>`
  : typeof v === 'number' ? `<c r="${at}" s="${MONEY}"><v>${v}</v></c>`
  : v === '' ? '' : `<c r="${at}"${header ? ` s="${HEADER}"` : ''} t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`

function sheetXml(rows: Cell[][], widths: number[], opt: { styles?: number[]; lists?: Record<number, string> } = {}) {
  const lists = Object.entries(opt.lists ?? {})
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`
    + `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    + `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"${opt.styles?.[i] ? ` style="${opt.styles[i]}"` : ''}/>`).join('')}</cols>`
    + `<sheetData>${rows.map((r, y) => `<row r="${y + 1}">${r.map((v, x) => cellXml(v, `${col(x)}${y + 1}`, y === 0)).join('')}</row>`).join('')}</sheetData>`
    + (lists.length ? `<dataValidations count="${lists.length}">${lists.map(([x, from]) => `<dataValidation type="list" allowBlank="1" showErrorMessage="0" sqref="${col(Number(x))}2:${col(Number(x))}${ROWS}"><formula1>${xml(from)}</formula1></dataValidation>`).join('')}</dataValidations>` : '')
    + `</worksheet>`
}

export interface TemplateInput { L: Say; lang: LangCode; accounts: string[]; custom: Array<{ label: string }>; today: string }

export function template({ L, lang, accounts, custom, today }: TemplateInput): Blob {
  const head = [L('日期'), L('说明'), L('出（花掉）'), L('进（收到）'), L('我的户口'), L('另一个户口（自己转给自己才填）'), L('分类'), L('个人或生意'), L('参考号码')]
  const label = (list: readonly { value: string }[], type: 'expense' | 'income') => list.map(c => getCategoryLabel(c.value, type, lang))
  const categories = [...new Set([...label(EXPENSE_CATEGORIES, 'expense'), ...label(INCOME_CATEGORIES, 'income'), ...custom.map(c => c.label)])]
  const books = [L('个人'), L('生意')], [first, second] = [accounts[0] ?? 'Maybank', accounts[1] ?? 'TNG eWallet']
  const names = [L('记账'), L('怎么填'), L('名单')]
  const widths = [13, 34, 13, 13, 24, 24, 20, 13, 20], styles = [DATE, 0, MONEY, MONEY]
  const day = { date: today }
  const example: Cell[][] = [head,
    [day, L('午餐'), 12.5, '', first, '', getCategoryLabel('restaurant', 'expense', lang), books[0], ''],
    ['', L('朋友还我钱（日期、户口不填，就跟上面一样）'), '', 50, '', '', '', '', ''],
    ['', L('自己转给自己，不算花费'), 100, '', first, second, '', '', ''],
    [], [L('日期写 31/12/2026 或 2026-12-31 都可以')], [L('分类不填也可以，系统照你以前的选择填')], [L('填好「{x}」那一页，存档，再到「对账单」上传', { x: names[0] })]]
  const lists: Cell[][] = [[head[4], head[6], head[7]], ...Array.from({ length: Math.max(accounts.length, categories.length) }, (_, i) => [accounts[i] ?? '', categories[i] ?? '', books[i] ?? ''])]
  const range = (x: number, n: number) => `'${names[2].replace(/'/g, "''")}'!$${col(x)}$2:$${col(x)}$${Math.max(n, 1) + 1}`
  const sheets = [
    sheetXml([head], widths, { styles, lists: { 4: range(0, accounts.length), 5: range(0, accounts.length), 6: range(1, categories.length), 7: range(2, 2) } }),
    sheetXml(example, widths, { styles }), sheetXml(lists, [28, 28, 14]),
  ]
  const rels = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', pack = 'http://schemas.openxmlformats.org/package/2006', main = 'application/vnd.openxmlformats-officedocument.spreadsheetml'
  const files: Record<string, string> = {
    '[Content_Types].xml': `<Types xmlns="${pack}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>`
      + `<Override PartName="/xl/workbook.xml" ContentType="${main}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${main}.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${main}.worksheet+xml"/>`).join('')}</Types>`,
    '_rels/.rels': `<Relationships xmlns="${pack}/relationships"><Relationship Id="rId1" Type="${rels}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${rels}"><sheets>${names.map((n, i) => `<sheet name="${xml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${pack}/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${rels}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId9" Type="${rels}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/></numFmts>`
      + `<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts>`
      + `<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF047857"/><bgColor indexed="64"/></patternFill></fill></fills>`
      + `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>`
      + `<cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
    ...Object.fromEntries(sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, s])),
  }
  const text = new TextEncoder()
  return new Blob([zip(Object.entries(files).map(([name, data]) => ({ name, data: text.encode(data.startsWith('<?xml') ? data : `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${data}`) })))],
    { type: `${main}.sheet` })
}
