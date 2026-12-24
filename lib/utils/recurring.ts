import { tidyKey } from './tidy'

// Payments that come back every month and are not on the bills page yet.

export interface PaidRow { merchant_name: string | null; description: string | null; amount: number; transaction_date: string; expense_category: string | null; account_name: string }
export interface Recurring { key: string; name: string; amount: number; day: number; months: number; last: string; category: string | null }

// These go up and down with use; anything else must cost the same each time
const VARIES = new Set(['electricity_tnb', 'water_syabas', 'internet_telco', 'insurance'])
const NEVER = new Set(['loan_repayment', 'stock_purchase', 'investment', 'savings'])

const monthNo = (d: string) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7))
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] }

/** `known`: names already on the bills, reminders and loans pages. */
export function findRecurring(rows: PaidRow[], known: string[]): Recurring[] {
  // "Stopped" is judged against the payment's own account: one coffee typed in today says
  // nothing about a card whose last statement is from September.
  const newest = new Map<string, string>()
  for (const r of rows) if (r.transaction_date > (newest.get(r.account_name) ?? '')) newest.set(r.account_name, r.transaction_date)
  const names = known.map(n => n.toLowerCase().trim()).filter(n => n.length >= 3)
  const groups = new Map<string, PaidRow[]>()
  for (const r of rows) {
    const key = tidyKey(r)
    if (key.length < 3 || NEVER.has(r.expense_category ?? '')) continue
    groups.set(key, [...(groups.get(key) ?? []), r])
  }
  const out: Recurring[] = []
  for (const [key, all] of groups) {
    if (names.some(n => key.includes(n) || n.includes(key))) continue
    const mid = median(all.map(r => Number(r.amount)))
    const slack = VARIES.has(all[0].expense_category ?? '') ? 0.5 : 0.05
    const same = all.filter(r => Math.abs(Number(r.amount) - mid) <= mid * slack).sort((a, b) => a.transaction_date.localeCompare(b.transaction_date))
    const months = new Set(same.map(r => monthNo(r.transaction_date)))
    const last = same.at(-1)
    if (!last || months.size < 3) continue
    if (all.length > months.size * 1.34) continue                                          // several times a month = shopping
    if (Math.max(...months) - Math.min(...months) + 1 > months.size + 1) continue          // one missed month is fine, gaps are not
    if (monthNo(newest.get(last.account_name)!) - monthNo(last.transaction_date) > 1) continue                     // stopped already
    out.push({ key, name: last.merchant_name || last.description || key, amount: Number(last.amount), day: Number(last.transaction_date.slice(8)), months: months.size, last: last.transaction_date, category: last.expense_category })
  }
  return out.sort((a, b) => b.amount - a.amount)
}
