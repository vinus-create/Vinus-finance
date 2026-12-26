// node lib/utils/statement.test.mjs — statements read without AI. The PDFs are made here, with the columns where the real ones have them; every name and amount is invented.
import assert from 'node:assert/strict'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import '../../scripts/ts-imports.mjs'
const { pdfWords } = await import('./pdf-text.ts')
const { readStatementText } = await import('./statement-text.ts')
const { readTng } = await import('./tng.ts')
const TODAY = '2026-12-26'

/** pages of [x, y from the top, text, right?]; right = the text ends at x */
async function pdf(pages, size = [595, 842]) {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica)
  for (const words of pages) {
    const page = doc.addPage(size)
    for (const [x, y, text, right] of words) page.drawText(text, { x: right ? x - font.widthOfTextAtSize(text, 7) : x, y: size[1] - y, size: 7, font })
  }
  return pdfWords(await doc.save())
}
const short = r => r.transactions.map(t => [t.transaction_date, t.type === 'income' ? t.amount : t.type === 'expense' ? -t.amount : `${t.account_name || '?'}>${t.to_account_name ?? '?'} ${t.amount}`, t.merchant_name])

// ── a sign behind the amount, the balance on every line, the words on the lines below, two pages ──
const mbbHead = y => [[28, y, 'TARIKH MASUK'], [335, y, 'JUMLAH URUSNIAGA'], [426, y, 'BAKI PENYATA'], [30, y + 20, 'ENTRY DATE'], [185, y + 20, 'TRANSACTION DESCRIPTION'], [331, y + 20, 'TRANSACTION AMOUNT'], [417, y + 20, 'STATEMENT BALANCE']]
const mbb = (last = '1,250.40') => pdf([
  [[214, 60, 'Maybank Islamic Berhad'], [311, 132, 'STATEMENT DATE'], [449, 123, '31/01/26'], [313, 145, 'NOMBOR AKAUN'], [426, 158, '557100001234'], ...mbbHead(224), [126, 256, 'BEGINNING BALANCE'], [471, 256, '1,000.00', 1],
    [43, 268, '30/12'], [126, 268, 'TRANSFER FR A/C'], [395, 268, '400.00-', 1], [471, 268, '600.00', 1], [134, 280, 'TAN AH KOW          *'], [134, 292, 'Director withdrawal'], [31, 693, 'BAKI LEGAR'], [151, 693, '='], [53, 726, 'Semua maklumat dan baki']],
  [[214, 60, 'Maybank Islamic Berhad'], ...mbbHead(224), [43, 268, '06/01'], [126, 268, 'INTER-BANK PAYMENT INTO A/C'], [395, 268, '650.40+', 1], [471, 268, last, 1], [134, 280, 'MARKET PAY SDN BHD'], [134, 292, '1111222233334444555'], [126, 316, 'ENDING BALANCE :'], [471, 316, last, 1]],
])
const m = readStatementText(await mbb(), TODAY, ['1234'])
assert.deepEqual(short(m), [['2025-12-30', -400, 'TAN AH KOW'], ['2026-01-06', 650.4, 'MARKET PAY SDN BHD']], 'December on the statement of January is last year')
assert.deepEqual([m.accountInfo.bank_name, m.accountInfo.account_number, m.accountInfo.opening_balance, m.accountInfo.closing_balance, m.accountInfo.statement_date], ['Maybank Islamic', '557100001234', 1000, 1250.4, '2026-01-31'])
assert.deepEqual([m.transactions[1].reference_number, m.transactions[0].description], ['1111222233334444555', 'TRANSFER FR A/C TAN AH KOW * Director withdrawal'])
assert.equal(readStatementText(await mbb('1,250.41'), TODAY), null, 'one sen off: the AI has to look')

// ── two money columns, the date glued to the words ──
const cimb = await pdf([[[42, 56, 'CIMB Bank Berhad'], [357, 109, 'Statement Date / Tarikh Penyata'], [507, 109, '15/05/2026'], [38, 241, 'Account No'], [151, 241, '70-1234567-8'],
  [50, 262, 'Date'], [137, 262, 'Description'], [258, 262, 'Ref No'], [316, 262, 'Withdrawal'], [381, 262, 'Deposits'], [447, 262, 'Tax'], [502, 262, 'Balance'], [48, 270, 'Tarikh'], [508, 270, 'Baki'],
  [81, 292, 'OPENING BALANCE'], [551, 292, '1,500.05', 1], [37, 306, '28/04/2026 DUITNOW TO ACCOUNT'], [425, 306, '2,000.00', 1], [551, 306, '3,500.05', 1], [81, 315, 'home loan'], [185, 315, 'TAN AH'], [81, 324, 'TAN AH KOW'],
  [37, 347, '30/04/2026 CREDIT INTEREST'], [425, 347, '0.20', 1], [551, 347, '3,500.25', 1], [37, 399, '04/05/2026 I-PYMT TO LOAN/FINANCING'], [364, 399, '1,200.00', 1], [551, 399, '2,300.25', 1], [81, 408, 'DD0000A000A000000001'],
  [335, 451, 'CLOSING BALANCE / BAKI PENUTUP'], [551, 451, '2,300.25', 1], [37, 462, 'Important Notice / Notis Penting']]])
const c = readStatementText(cimb, TODAY)
assert.deepEqual(short(c), [['2026-04-28', 2000, 'TAN AH KOW'], ['2026-04-30', 0.2, null], ['2026-05-04', -1200, null]], '"TO ACCOUNT" in the deposit column came in')
assert.ok(!c.transactions.at(-1).description.includes('Important'))

// ── the day is printed once, the page breaks inside a payment ──
const pbbHead = y => [[57, y, 'DATE'], [92, y, 'TRANSACTION'], [320, y, 'DEBIT'], [405, y, 'CREDIT'], [497, y, 'BALANCE']]
const pbb = await pdf([
  [[320, 176, 'Tarikh Penyata / Statement Date'], [473, 176, '20 May 2026'], [475, 148, '4000002233'], ...pbbHead(357), [57, 379, '20/04'], [92, 379, 'Balance From Last Statement'], [524, 379, '310.29', 1],
    [57, 393, '24/04'], [92, 393, 'DR-ECP 500001 2604240000000001'], [353, 393, '3.43', 1], [524, 393, '306.86', 1], [92, 407, 'PB Signature'], [92, 421, 'KEDAI HIJAU SDN BHD T100000000001'], [92, 435, 'Balance C/F'], [524, 435, '306.86', 1]],
  [[56, 120, 'TAN AH KOW'], ...pbbHead(176), [57, 198, '24/04'], [92, 198, 'Balance B/F'], [524, 198, '306.86', 1], [92, 212, 'FPX - TPAIPAY88 PBB0233'], [92, 226, 'DUITNOW TRSF DR 600001 TAN AH KOW'], [353, 226, '200.00', 1], [524, 226, '106.86', 1], [92, 240, 'HOME LOAN'], [92, 254, 'Closing Balance In This Statement'], [524, 254, '106.86', 1]],
])
assert.deepEqual(short(readStatementText(pbb, TODAY)), [['2026-04-24', -3.43, 'KEDAI HIJAU SDN BHD'], ['2026-04-24', -200, 'TAN AH KOW']])

// ── a card: no balance per line, CR for money in, what is owed grows ──
const card = total => pdf([[[40, 40, 'United Overseas Bank (Malaysia) Bhd'], [300, 60, 'Statement Date 18 NOV 2026'], [40, 100, 'Transaction Date'], [150, 100, 'Description'], [480, 100, 'Amount (RM)'], [150, 115, 'PREVIOUS BALANCE'], [530, 115, '500.00', 1],
  [40, 130, '20 OCT'], [150, 130, 'KEDAI MAKAN PENANG MY'], [530, 130, '80.50', 1], [40, 142, '02 NOV'], [150, 142, "PAYMENT REC'D WITH THANKS"], [530, 142, '500.00 CR', 1], [150, 160, 'TOTAL BALANCE DUE'], [530, 160, total, 1]]])
assert.deepEqual(short(readStatementText(await card('80.50'), TODAY)), [['2026-10-20', -80.5, 'KEDAI MAKAN PENANG MY'], ['2026-11-02', 500, "PAYMENT REC'D WITH THANKS"]])
assert.equal(readStatementText(await card('90.50'), TODAY), null)
assert.equal(readStatementText(await pdf([[[40, 40, 'Just a letter']]]), TODAY), null)
assert.equal(await pdfWords(new TextEncoder().encode('%PDF-fake')), null)

// ── Touch 'n Go ──
const X = [20, 80, 140, 230, 295, 460, 700, 800], tngHead = (y, last) => ['Date', 'Status', 'Transaction Type', 'Reference', 'Description', 'Details', 'Amount (RM)', last].map((s, i) => [i === 6 ? 658 : i === 7 ? 750 : X[i], y, s])
const line = (y, date, type, ref, words, amount, balance, status = 'Success') => [[X[0], y, date], [X[1], y, status], ...[type].flat().map((s, i) => [X[2], y + i * 10, s]), ...[ref].flat().map((s, i) => [X[3], y + i * 10, s]), ...[words].flat().map((s, i) => [X[4], y + i * 10, s]), [X[5], y, '2026111413100300'], [X[6], y, `RM${amount}`, 1], [X[7], y, `RM${balance}`, 1]]
const foot = [[20, 560, '*This is a system generated email. Please do not reply.'], [20, 570, '+603 5022 3888. The operating hours are']]
const RELOAD = ['Quick Reload Payment (via GO+', 'Balance)'], HOP = 'Via eWallet to GO+'
const tng = await pdf([
  [[291, 60, 'TNG WALLET TRANSACTION HISTORY'], [20, 90, 'Wallet ID'], [190, 90, '100000005678'], [20, 110, 'Transaction Period'], [190, 110, '1 November 2026 - 30 November 2026'], [20, 140, 'TNG WALLET TRANSACTION'], ...tngHead(160, 'Wallet Balance'),
    ...line(180, '1/11/2026', 'Reload', ['20261101101', '10000A1'], RELOAD, '12.00', '12.00'), ...line(210, '1/11/2026', 'DuitNow QR TNGD', ['20261101101', '10000A2'], 'SITI AMINAH', '12.00', '0.00'),
    ...line(240, '2/11/2026', ['DUITNOW_RECEI', 'VEFROM'], ['20261102111', '21700B1'], 'AH KOW TRADING', '1,600.00', '1,600.00'), ...line(270, '2/11/2026', 'eWallet Cash Out', '20261102131003', HOP, '1,600.00', '0.00'), ...foot],
  [...line(100, '3/11/2026', 'DuitNow QR TNGD', '20261103F', 'KEDAI GAGAL', '5.00', '0.00', 'Failed'), ...line(130, '5/11/2026', 'Reload', '20261105101A3', RELOAD, '54.90', '54.90'), [140, 160, 'x', 0],
    ...line(190, '5/11/2026', 'Payment', '20261105101A4', ['Kedai Runcit', 'Contoh'], '54.90', '0.00'), ...line(220, '6/11/2026', 'Receive from Wallet', '20261106111', 'LIM AH LIAN', '20.00', '20.00'), ...line(250, '7/11/2026', 'Refund', '20261107111', 'Kedai Runcit', '2.30', '22.30'),
    ...line(280, '9/11/2026', 'Reload', '20261109PBB', 'Public Bank', '100.00', '122.30'),
    [20, 320, 'GO+ TRANSACTION'], ...tngHead(340, 'GO+ Balance'), ...line(360, '1/11/2026', 'GO+ Daily Earnings', 'MMF1', 'Daily Interest', '0.0213', '300.02'), ...line(385, '2/11/2026', 'GO+ Cash In', 'MMF2', HOP, '1,600.00', '1,888.02'),
    ...line(410, '3/11/2026', 'GO+ Daily Earnings', 'MMF3', 'Daily Interest', '0.15', '1,888.17'), ...line(435, '10/11/2026', 'GO+ Cash In', 'MMF4', 'Auto Cash In', '500.00', '2,333.27'), ...foot],
].map(p => p.filter(w => w[2] !== 'x')), [842, 595])
const t = readTng(tng, TODAY)
assert.deepEqual(short(t), [['2026-11-01', -12, 'SITI AMINAH'], ['2026-11-02', 1600, 'AH KOW TRADING'], ['2026-11-03', 0.17, 'GO+'], ['2026-11-05', -54.9, 'Kedai Runcit Contoh'], ['2026-11-06', 20, 'LIM AH LIAN'], ['2026-11-07', 2.3, 'Kedai Runcit'], ['2026-11-09', '?>TNG eWallet 100', 'Public Bank'], ['2026-11-10', '?>TNG eWallet 500', 'Auto Cash In']], 'no hop to or from GO+ is left, and the interest is one line')
assert.equal(t.transactions[0].reference_number, '2026110110110000A2', 'a number that runs over two lines'); assert.deepEqual(t.transactions.map(x => x.stall), [true, ...Array(7).fill(undefined)]); assert.equal(t.transactions[5].income_category, 'refund')
const i = t.accountInfo
assert.deepEqual([i.bank_name, i.account_number, i.statement_period_start, i.statement_date, i.closing_balance], ['TNG eWallet', '100000005678', '2026-11-01', '2026-11-30', 2455.57], 'wallet 122.30 and GO+ 2,333.27 are one purse')
assert.ok(Math.abs(i.opening_balance + t.transactions.reduce((s, x) => s + (x.type === 'income' || x.to_account_name === 'TNG eWallet' ? 1 : -1) * x.amount, 0) - i.closing_balance) < 0.005, 'and it adds up')
assert.ok(Math.abs(i.opening_balance - 300) < 0.02, 'the quick reload of the first day came after the interest')
assert.equal(readTng(cimb, TODAY), null)
const as = name => readTng(tng.map(p => p.map(w => w.str === 'SITI AMINAH' ? { ...w, str: name } : w)), TODAY).transactions[0]
assert.deepEqual(['GWP0026110100000000000000001 100', 'PLUS', 'JPP', '99 Speedmart', 'Apple Services', 'PLUSH TOYS'].map(n => [as(n).expense_category, as(n).stall]), [['shopee', undefined], ['tol', undefined], ['tol', undefined], ['grocery', undefined], ['subscription', undefined], ['other_expense', true]], 'names nobody has to ask about')
const moved = tng.map(p => p.map(w => ({ ...w, x: w.x - 10 })))
assert.deepEqual(readTng(moved, TODAY), t, 'the heading says where the columns stand')
assert.equal(readTng(tng.map(p => p.map(w => /^RM\d/.test(w.str) && w.x > 740 ? { ...w, str: 'RM9.99' } : w)), TODAY), null, 'balances that do not follow: not read')

// ── whose money is it? what the reader found, put on my accounts ──
const { normalizeStatementTransfers, asLastTime } = await import('./transfer-match.ts')
const { pickAccount } = await import('./account-alias.ts')
const { printedBefore, sameLines } = await import('./dedup.ts')
const { accountBooks, whose } = await import('./books.ts')
const acc = (name, account_type = 'bank', institution = null) => ({ id: name, name, account_type, institution })
const accounts = [acc('Public Bank'), acc('CIMB'), acc('UOB ONE', 'credit_card'), acc('TNG eWallet', 'ewallet'), acc('ShopeePay', 'ewallet'), acc('Moomoo', 'investment'), acc('Maybank Trade', 'investment', 'Maybank'), acc('Rainy Day', 'investment')], me = { accounts, names: ['TAN AH KOW'] }
const row = (type, words, more = {}) => ({ type, amount: 100, currency: 'MYR', expense_category: type === 'expense' ? 'other_expense' : null, income_category: type === 'income' ? 'other_income' : null, description: words, merchant_name: words, reference_number: null, transaction_date: '2026-11-05', account_name: 'Public Bank', to_account_name: null, ledger: 'personal', is_tax_deductible: false, confidence: 1, ...more })
const put = (rows, account = 'Public Bank', past = []) => {
  normalizeStatementTransfers(rows, { account, kind: accounts.find(a => a.name === account).account_type, me, resolve: n => pickAccount(n, accounts)?.name ?? null }); asLastTime(rows, past, account, me)
  return rows.map(r => r.type === 'transfer' ? `${r.account_name || '?'} > ${r.to_account_name ?? '?'}` : r.expense_category ?? r.income_category)
}
assert.deepEqual(put([row('expense', 'DUITNOW TRSF DR TAN AH KOW HOME LOAN'), row('expense', 'LOAN PYMT-ATM/EFT 7000000001 TAN AH KOW', { expense_category: 'loan_repayment' }), row('expense', 'SHOPEEPAY TOP UP'), row('expense', 'SHOPEEPAY KEDAI ABU'), row('expense', 'MOOMOO SECURITIES MALAYSIA SDN'),
  row('expense', 'TRANSFER FR A/C ACMEPARTS SDN BHD MBB CT'), row('income', 'GREEN ENTERPRISE TAN AH KOW TABLE')]),
  ['Public Bank > ?', 'loan_repayment', 'Public Bank > ShopeePay', 'other_expense', 'Public Bank > Moomoo', 'other_expense', 'other_income'], 'my name on a transfer is my money, on a loan it is the bill')
// what the AI calls a transfer
const ai = (words, from, to) => row('transfer', words, { account_name: from, to_account_name: to })
assert.deepEqual(put([ai('CC CLEAR', 'Public Bank', 'Public Bank'), ai('LOAN PYMT-ATM/EFT', 'Public Bank', null), ai('LIM AH LIAN', '', 'Public Bank'), ai('DUITNOW LIM AH LIAN MAYBANK', 'Public Bank', 'Maybank'), ai('IBG', 'Public Bank', 'RHB'), ai('ATM WDL PENANG', 'Public Bank', null), ai('FPX REFUND SHOP SDN BHD', '', 'Public Bank')]),
  ['Public Bank > ?', 'loan_repayment', 'other_income', 'other_expense', 'Public Bank > ?', 'Public Bank > ?', 'refund'], 'no transfer to itself, none to a stranger, and no account opened for a bank I am not with')
assert.deepEqual(put([ai('FOREIGN TRX SHOP', 'UOB', null), ai("PAYMENT REC'D WITH THANKS", '', 'UOB')], 'UOB ONE'), ['other_expense', '? > UOB ONE'], 'a card spends, it does not transfer')
const past = [row('transfer', 'Evergreen Asset Management', { to_account_name: 'Rainy Day' }), row('income', 'MARKET PAY SDN BHD', { income_category: 'marketplace_payout' }), row('transfer', 'LIM', { to_account_name: 'CIMB' }), row('transfer', 'OTHER FUND', { to_account_name: 'CIMB' }), row('transfer', 'OTHER FUND', { to_account_name: 'Rainy Day' })]
assert.deepEqual(put([row('expense', 'EVERGREEN ASSET MGMT BHD'), row('income', 'MARKET PAY SDN BHD'), row('expense', 'LIM'), row('expense', 'OTHER FUND')], 'Public Bank', past), ['Public Bank > Rainy Day', 'marketplace_payout', 'other_expense', 'other_expense'], 'like last month, when last month was clear')

// ── one payment printed by two files, in other words ──
const paper = { from: '2026-10-16', to: '2026-11-15' }, bank = (d, words) => ({ ...row('expense', words), transaction_date: d })
assert.deepEqual([['2026-11-02', 'x', 'y', paper], ['2026-11-16', 'MONTHLY 0001P KOPERASI ABC', 'Koperasi Abc repayment', paper], ['2026-11-16', 'KEDAI SATU', 'KEDAI DUA', paper], ['2026-11-02', 'x', 'x', null]].map(([d, a, b, p]) => printedBefore(bank(d, a), { ...bank(d, b), paper: p })), [true, true, false, false])
// one statement uploaded twice, read by the AI in other words: a wrong day and a wrong shop are still the same line; a second coffee is not
const twice = (now, then) => [...sameLines(now.map(([d, w]) => bank(d, w)), then.map(([d, w]) => ({ ...bank(d, w), paper })), 'Public Bank')].map(r => r.merchant_name)
assert.deepEqual(twice([['2026-10-28', 'KEDAI KOPI ABU'], ['2026-10-19', 'CLINIC PARKING'], ['2026-11-05', 'BAKERY LIM'], ['2026-11-07', 'BAKERY LIM TWO']], [['2026-10-30', 'KOPI ABU'], ['2026-10-19', 'PLAZA PARKING'], ['2026-11-05', 'BAKERY LIM']]), ['CLINIC PARKING', 'BAKERY LIM', 'KEDAI KOPI ABU'])
assert.deepEqual(twice([['2026-11-17', 'KEDAI KOPI ABU'], ['2026-10-25', 'KEDAI KOPI ABU']], [['2026-11-14', 'KOPI ABU']]), [], 'the next statement, or another week: a new payment')

// ── what I said about an account, before and after migration 006 ──
assert.deepEqual([whose({ notes: 'my card\nledger:personal', ledger: 'business' }), whose({ ledger: 'both' }), whose({ notes: null })], ['personal', 'both', null])
assert.equal(accountBooks([{ name: 'UOB ONE', notes: 'ledger:personal' }], [{ type: 'expense', account_name: 'UOB ONE', ledger: 'business' }]).isBusiness('UOB ONE'), false)
console.log('statement.test: all checks passed')
