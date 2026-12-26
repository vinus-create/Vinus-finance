// node lib/utils/sheet.test.mjs — the Excel template, filled in and read back without AI, and tables a bank lets me download
import assert from 'node:assert/strict'
import { deflateRawSync } from 'node:zlib'
import '../../scripts/ts-imports.mjs'
const { template } = await import('./sheet-template.ts')
const { readSheet } = await import('./sheet-read.ts')
const { WORDS } = await import('../i18n/words.ts')
const { sayer } = await import('../i18n/say.ts')
const { zip } = await import('./zip.ts')
const ACCOUNTS = ['Bank A', 'Wallet & Co'], opt = { today: '2026-12-26', account: n => ACCOUNTS.find(a => a.toLowerCase() === n.toLowerCase()) ?? null, custom: [{ slug: 'custom_cat', label: '猫粮', kind: 'expense' }], isBusiness: a => a === 'Wallet & Co' }
const short = r => r.rows.map(t => [t.transaction_date, t.type, t.amount, t.account_name, t.to_account_name, t.expense_category ?? t.income_category, t.ledger])
const bytes = async blob => Buffer.from(await blob.arrayBuffer())

for (const [i, lang] of ['zh', 'en', 'ms'].entries()) {
  const L = sayer(i ? Object.fromEntries(Object.entries(WORDS).map(([k, v]) => [k, v[i - 1]])) : null)
  const file = await bytes(template({ L, lang, accounts: ACCOUNTS, custom: opt.custom, today: '2026-12-01' })), text = file.toString('utf8')
  assert.deepEqual(readSheet(file, opt), { rows: [], bad: [], unknown: [], noAccount: false }, `${lang}: the empty template is understood`)
  assert.ok(text.includes('Wallet &amp; Co') && text.includes('猫粮'))

  // filled in the way Excel saves it: shared texts, days as numbers, packed
  const sheet1 = text.slice(text.indexOf('<worksheet'), text.indexOf('</worksheet>') + 12), head = /<row r="1">.*?<\/row>/s.exec(sheet1)[0]
  const eat = { zh: '吃', en: 'Eat', ms: 'Makan' }[lang], shop = L('生意')
  const shared = ['Lunch <b>', 'Bank A', eat, 'Wallet & Co', shop, 'Paid back', 'To my wallet', '猫粮']
  const c = (at, v) => typeof v === 'number' ? `<c r="${at}"><v>${v}</v></c>` : `<c r="${at}" t="s"><v>${shared.indexOf(v)}</v></c>`
  const rows = `<row r="2">${c('A2', 46357)}${c('B2', 'Lunch <b>')}${c('C2', 12.5)}<c r="D2" s="3"/>${c('E2', 'Bank A')}${c('G2', eat)}</row><row r="3" spans="1:9"/><row r="4">${c('B4', 'Paid back')}${c('D4', 1050)}</row>`
    + `<row r="5"><c r="A5" t="inlineStr"><is><t>2/12/2026</t></is></c>${c('B5', 'To my wallet')}${c('C5', 100)}${c('F5', 'Wallet & Co')}</row><row r="6">${c('B6', '猫粮')}${c('C6', 30)}${c('E6', 'Wallet & Co')}${c('G6', '猫粮')}</row><row r="7">${c('B7', '猫粮')}${c('C7', 5)}${c('E7', 'Bank A')}${c('H7', shop)}</row>`
  const parts = { 'xl/workbook.xml': '<workbook><sheets><sheet name="x" sheetId="4" r:id="rId7"/><sheet name="y" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet2.xml"/><Relationship Target="/xl/worksheets/sheet1.xml" Id="rId7"/></Relationships>',
    'xl/sharedStrings.xml': `<sst>${shared.map(s => `<si><r><t xml:space="preserve">${s.replace(/&/g, '&amp;').replace(/</g, '&lt;').slice(0, 2)}</t></r><r><t>${s.slice(2).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</t></r></si>`).join('')}</sst>`,
    'xl/worksheets/sheet1.xml': `<worksheet><sheetData>${head}${rows}</sheetData></worksheet>` }
  const packed = await bytes(zip(Object.entries(parts).map(([name, d]) => ({ name, data: new Uint8Array(deflateRawSync(Buffer.from(d))) }))))
  for (let p = packed.indexOf(Buffer.from([0x50, 0x4b, 1, 2])); p > 0; p = packed.indexOf(Buffer.from([0x50, 0x4b, 1, 2]), p + 4)) packed.writeUInt16LE(8, p + 10)
  const r = readSheet(packed, opt)
  assert.deepEqual(short(r), [['2026-12-01', 'expense', 12.5, 'Bank A', null, 'restaurant', 'personal'], ['2026-12-01', 'income', 1050, 'Bank A', null, 'other_income', 'personal'],
    ['2026-12-02', 'transfer', 100, 'Bank A', 'Wallet & Co', null, 'personal'], ['2026-12-02', 'expense', 30, 'Wallet & Co', null, 'custom_cat', 'business'], ['2026-12-02', 'expense', 5, 'Bank A', null, 'other_expense', 'business']], lang)
  assert.equal(r.rows[0].description, 'Lunch <b>')
}

// ── a table from a bank, and what is wrong in a file is said with its row number ──
const csv = s => readSheet(Buffer.from(s), opt)
const bank = csv('\uFEFFAccount: 123\r\n\r\nTransaction Date,Transaction Description,Debit,Credit,Balance\r\n01/12/2026,"KEDAI ""A"", PENANG",12.50,,100.00\r\n03 Dec 2026,SALARY,,"2,000.00","2,100.00"\r\n04/12/2026,CLOSING BALANCE,,,2100\r\n')
assert.deepEqual(short(bank).map(r => r.slice(0, 3)), [['2026-12-01', 'expense', 12.5], ['2026-12-03', 'income', 2000]]); assert.equal(bank.rows[0].description, 'KEDAI "A", PENANG'); assert.equal(bank.noAccount, true)
assert.deepEqual(short(csv('Date;Details;Amount;Account\n2026-12-01;x;-5;Bank A\n2026-12-02;y;7;bank a')).map(r => r.slice(1, 4)), [['expense', 5, 'Bank A'], ['income', 7, 'Bank A']])
const wrong = csv('日期,说明,出,进,我的户口\n2026-12-01,a,5,,Bank A\n昨天,b,5,,\n2026-12-02,c,abc,,\n2027-01-05,d,5,,\n2026-12-03,e,5,5,\n2026-12-03,f,5,,Bank Z\n2026-12-03,g,,,')
assert.deepEqual([wrong.bad, wrong.unknown, wrong.rows.length], [[3, 4, 5, 6, 8], ['Bank Z'], 2], 'nothing goes missing quietly')
assert.equal(readSheet(Buffer.from(new TextEncoder().encode('hello')), opt), null)
assert.equal(readSheet(Buffer.from('PK broken'), opt), null)
console.log('sheet: ok')
