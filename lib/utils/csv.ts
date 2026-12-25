// Excel runs a cell that starts with one of these as a formula, and these texts come from other people's bank lines
const cell = (v: unknown) => {
  let s = v == null ? '' : String(v)
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** The BOM makes Excel read Chinese names as UTF-8. */
export const toCsv = (lines: unknown[][]) => '\uFEFF' + lines.map(l => l.map(cell).join(',')).join('\r\n')

export const TXN_COLUMNS = {
  Date: 'transaction_date', Time: 'transaction_time', Type: 'type', Amount: 'amount', Currency: 'currency', Merchant: 'merchant_name', Description: 'description',
  'Expense Category': 'expense_category', 'Income Category': 'income_category', Account: 'account_name', 'To Account': 'to_account_name', Book: 'ledger',
  Reference: 'reference_number', 'Tax Deductible': 'is_tax_deductible',
} as const

export const transactionsCsv = (rows: Array<Record<string, unknown>>) =>
  toCsv([Object.keys(TXN_COLUMNS), ...rows.map(r => Object.values(TXN_COLUMNS).map(c => c === 'is_tax_deductible' ? (r[c] ? 'Yes' : 'No') : r[c]))])
