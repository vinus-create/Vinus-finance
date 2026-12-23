// Grouping and one-tap fixing of uncategorised rows (/tidy). Pure, no runtime
// imports, so lib/utils/logic.test.mjs can run it directly in Node.

/** Rule/choice value for "my own money moving": the row becomes a transfer, outside income and spending. */
export const OWN_TRANSFER = 'own_transfer'

export interface TidyRow {
  id: string
  type: 'expense' | 'income' | 'transfer'
  amount: number
  merchant_name: string | null
  description: string | null
  transaction_date: string
  account_name: string
  to_account_name: string | null
  ledger: string | null
  expense_category: string | null
  income_category: string | null
}

export interface TidyGroup { key: string; name: string; type: 'expense' | 'income'; total: number; business: boolean; rows: TidyRow[] }

/** Merchant text without its company suffix. Stays a substring of the original, so it also works as a rule pattern. */
export function tidyKey(row: Pick<TidyRow, 'merchant_name' | 'description'>): string {
  const raw = (row.merchant_name || row.description || '').trim().toLowerCase()
  return raw.replace(/\s*\b(sdn\.?|bhd\.?|berhad|plt)(\s.*|$)/, '').replace(/[\s.,*-]+$/, '') || raw
}

/** Same type + same merchant; "Vcm ACMEPARTS SDN. BHD." and "Director withdrawal X" join "acmeparts" and "x". Biggest total first. */
export function groupRows(rows: TidyRow[]): TidyGroup[] {
  const groups = new Map<string, TidyGroup>()
  for (const r of rows) {
    if (r.type === 'transfer') continue
    const key = tidyKey(r)
    const id = `${r.type}|${key}`
    const g = groups.get(id) ?? { key, name: r.merchant_name || r.description || '（没有名字）', type: r.type, total: 0, business: false, rows: [] }
    g.rows.push(r)
    groups.set(id, g)
  }
  // Fold longer names into a shorter one they contain. 5+ characters, else "vc" swallows everything.
  const byLength = [...groups.values()].sort((a, b) => a.key.length - b.key.length)
  const out: TidyGroup[] = []
  for (const g of byLength) {
    const host = out.find(h => h.type === g.type && h.key.length >= 5 && (` ${g.key}`).includes(` ${h.key}`))
    if (host) host.rows.push(...g.rows)
    else out.push(g)
  }
  for (const g of out) {
    g.total = g.rows.reduce((s, r) => s + Number(r.amount), 0)
    g.business = g.rows.filter(r => r.ledger === 'business').length * 2 > g.rows.length
  }
  return out.sort((a, b) => b.total - a.total)
}

export type TidyPatch = Pick<TidyRow, 'type' | 'expense_category' | 'income_category' | 'account_name' | 'to_account_name'>

/** What to write on a row for the picked category. OWN_TRANSFER keeps the account's balance exactly as it was. */
export function tidyPatch(r: TidyRow, slug: string): TidyPatch {
  if (slug !== OWN_TRANSFER) {
    return {
      type: r.type, account_name: r.account_name, to_account_name: r.to_account_name,
      expense_category: r.type === 'expense' ? slug : null,
      income_category: r.type === 'income' ? slug : null,
    }
  }
  return r.type === 'income'   // money in: this account is the destination, source unknown
    ? { type: 'transfer', expense_category: null, income_category: null, account_name: '', to_account_name: r.account_name }
    : { type: 'transfer', expense_category: null, income_category: null, account_name: r.account_name, to_account_name: null }
}

/** Obvious answers to offer first. */
export function suggest(g: TidyGroup, ownNames: string[]): string | null {
  const k = g.key
  if (ownNames.some(n => n.length >= 5 && k.includes(n.toLowerCase()))) return OWN_TRANSFER
  if (/payment rec'?d|payment.*thank you|auto cash in|cash out to|\bcc clear\b/.test(k)) return OWN_TRANSFER
  if (g.type === 'income') return null
  if (/facebook ads|\bmeta ads|google ads|tiktok ads|facebk/.test(k)) return 'advertising'
  if (/logist|courier|j&t|ninja ?van|pos laju|poslaju|dhl|flash express|spx/.test(k)) return 'shipping'
  if (/suruhanjaya|\bssm\b|digicert|audit|secretar/.test(k)) return 'professional_fee'
  return null
}
