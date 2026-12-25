import { isMoneyBack, type FlowRow } from './money'

// "If I go on like this, how much cash is there in 90 days, and when is it lowest?" Pure.

const cents = (n: number) => Math.round(n * 100) / 100
const addDays = (day: string, n: number) => new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10)

// These have a due date, so they come from the reminders. Counting them in the usual spending as well would count them twice.
const HAS_A_DATE = new Set(['loan_repayment', 'rent_mortgage', 'electricity_tnb', 'water_syabas', 'internet_telco', 'insurance', 'subscription', 'income_tax'])
// Own money put aside, not spent
const PUT_ASIDE = new Set(['investment', 'savings', 'epf_kwsp', 'socso_perkeso'])

export interface MonthRow extends FlowRow { transaction_date: string; expense_category: string | null }
export interface UsualMonth { months: number; in: number; out: number; last: string | null }

/**
 * What a usual month looks like, from the last 6 months that have rows (statements arrive late, so the
 * newest months may be empty). The running month is left out: on the 5th it holds five days.
 */
export function usualMonth(rows: MonthRow[], today: string): UsualMonth {
  const running = today.slice(0, 7)
  const months = [...new Set(rows.map(r => r.transaction_date.slice(0, 7)))].filter(m => m < running).sort().slice(-6)
  let got = 0, spent = 0
  for (const r of rows) {
    if (!months.includes(r.transaction_date.slice(0, 7)) || (r.currency ?? 'MYR') !== 'MYR') continue
    const amount = Number(r.amount)
    if (isMoneyBack(r)) spent -= amount
    else if (r.type === 'income') got += amount
    else if (r.type === 'expense' && !HAS_A_DATE.has(r.expense_category ?? '') && !PUT_ASIDE.has(r.expense_category ?? '')) spent += amount
  }
  const n = Math.max(1, months.length)
  return { months: months.length, in: cents(got / n), out: cents(Math.max(0, spent) / n), last: months.at(-1) ?? null }
}

export interface Forecast { points: Array<{ date: string; cash: number }>; end: number; low: { date: string; cash: number }; dues: number }

/** Day by day: usual income and spending spread evenly, every known payment on its own date (overdue ones today). */
export function forecast(o: { today: string; days: number; cash: number; monthlyIn: number; monthlyOut: number; dues: Array<{ date: string; amount: number }> }): Forecast {
  const drift = (o.monthlyIn - o.monthlyOut) * 12 / 365
  const due = new Map<string, number>()
  for (const d of o.dues) { const day = d.date < o.today ? o.today : d.date; due.set(day, (due.get(day) ?? 0) + d.amount) }
  let cash = o.cash, paid = 0
  const points = Array.from({ length: o.days + 1 }, (_, i) => {
    const date = addDays(o.today, i), out = due.get(date) ?? 0
    cash += (i ? drift : 0) - out
    paid += out
    return { date, cash: cents(cash) }
  })
  return { points, end: points[o.days].cash, low: points.reduce((a, b) => b.cash < a.cash ? b : a), dues: cents(paid) }
}
