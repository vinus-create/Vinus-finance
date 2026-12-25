// The shops' months: what each platform settled, sent by HQ after its monthly export (shopee-ai-chat/finance_push.py). Pure.

export interface Shop { name: string; currency: string; rate: number; sales: number; fees: number; shipping: number; ads: number; other: number; loan?: number }
export type Payout = [day: string, shop: string, amount: number]
export interface ShopMonth { at: string; shops: Shop[]; payouts: Payout[]; goods: number | null }
export type ShopMonths = Record<string, ShopMonth>          // '2026-11' → that month
export interface BankRow { id: string; amount: number | string; transaction_date: string }

/** One month's shops for the P&L. arrived: bank rows that are the platforms' money. found / lost: this month's payouts with and without a bank row. waiting: the bank statement is not here yet. */
export interface ShopPart { month: ShopMonth; arrived: Set<string>; found: number; lost: Payout[]; waiting: boolean }

const dayNo = (d: string) => Date.parse(d) / 86_400_000
const total = (list: Payout[]) => list.reduce((s, p) => s + p[2], 0)

/**
 * Finds every payout on the bank statement. A platform pays to the cent, the same day or a few days later, so amount
 * and date are enough. In a month where hardly any of the money is found the statement has simply not been imported;
 * in any other month a payout that is not found is worth asking about.
 */
export function shopParts(months: ShopMonths, bank: BankRow[]): Record<string, ShopPart> {
  const byAmount = new Map<string, BankRow[]>()
  for (const b of [...bank].sort((x, y) => x.transaction_date.localeCompare(y.transaction_date))) {
    const k = Number(b.amount).toFixed(2)
    byAmount.set(k, [...byAmount.get(k) ?? [], b])
  }
  const arrived = new Set<string>(), parts: Record<string, ShopPart> = {}
  let seen = ''                                              // the statements reach at least this far
  for (const key of Object.keys(months).sort()) {
    const month = months[key]
    const lost = month.payouts.filter(p => {
      const hit = byAmount.get(p[2].toFixed(2))?.find(b => { const late = dayNo(b.transaction_date) - dayNo(p[0]); return late >= -1 && late <= 7 && !arrived.has(b.id) })
      if (!hit) return true
      arrived.add(hit.id)
      if (hit.transaction_date > seen) seen = hit.transaction_date
      return false
    })
    const waiting = total(lost) > total(month.payouts) * 0.8
    // without a statement and without the cost of the goods the month would look far too good, so it is left out
    if (!waiting || month.goods !== null) parts[key] = { month, arrived, found: month.payouts.length - lost.length, lost, waiting }
  }
  for (const p of Object.values(parts)) p.lost = p.lost.filter(x => x[0] <= seen)     // sent on the 31st, on the next statement
  return parts
}

/** How the platforms' money is named on a bank statement. Payoneer brings the foreign shops' money through Visa. */
const NAMES = /airpay|shopee|ecart|lazada|tiktok|ipo \(my\)|moneymatch|payoneer|visa payments/i
export const isPlatformMoney = (r: { id?: string; income_category?: string | null; description?: string | null; merchant_name?: string | null }, part: ShopPart) =>
  r.income_category === 'marketplace_payout' || (!!r.id && part.arrived.has(r.id)) || NAMES.test(`${r.description ?? ''} ${r.merchant_name ?? ''}`)

/** Sold and kept per shop in ringgit, over one or more months. */
export function perShop(months: Array<ShopMonth | null>) {
  const out = new Map<string, { name: string; sold: number; kept: number }>()
  for (const s of months.flatMap(m => m?.shops ?? [])) {
    const e = out.get(s.name) ?? { name: s.name, sold: 0, kept: 0 }
    e.sold += s.sales * s.rate
    e.kept += (s.sales + s.fees + s.shipping + s.ads + s.other) * s.rate
    out.set(s.name, e)
  }
  return [...out.values()].sort((a, b) => b.sold - a.sold)
}

/** Seller loans are paid out together with the sales money. Net for the month: + borrowed, − paid back. */
export const loanMoney = (m: ShopMonth) => m.shops.reduce((s, x) => s + (x.loan ?? 0) * x.rate, 0)
