import { isMoneyBack, type FlowRow } from './money'

// Profit and loss of the business book, on a cash basis: money counts on the day it moves.
// Tax, loan instalments and investments are not costs of running the shop, so they stand apart.

export interface PnlRow extends FlowRow { expense_category?: string | null; transaction_date: string }
export const COST_LINES = ['ads', 'fees', 'shipping', 'staff', 'premises', 'professional', 'software', 'other'] as const
export type CostLine = typeof COST_LINES[number]
export interface Pnl {
  revenue: number; stock: number; gross: number; costs: Record<CostLine, number>; net: number
  outside: { tax: number; loan: number; invest: number }
  /** rows still in "other": the more of these, the less the lines above mean */
  unsorted: number
  rows: number
}

const LINE: Record<string, CostLine | 'stock' | keyof Pnl['outside']> = {
  stock_purchase: 'stock', advertising: 'ads', platform_fee: 'fees', shipping: 'shipping',
  staff_salary: 'staff', epf_kwsp: 'staff', socso_perkeso: 'staff',
  rent_mortgage: 'premises', electricity_tnb: 'premises', water_syabas: 'premises', internet_telco: 'premises',
  professional_fee: 'professional', subscription: 'software',
  income_tax: 'tax', loan_repayment: 'loan', investment: 'invest', savings: 'invest',
}
// money in that the shop did not earn
const NOT_EARNED = new Set(['tax_refund', 'epf_withdrawal', 'gift', 'prize', 'government_aid', 'capital_gain', 'salary', 'bonus', 'allowance'])

const cents = (n: number) => Math.round(n * 100) / 100

export function profitAndLoss(rows: PnlRow[]): Pnl {
  const costs = Object.fromEntries(COST_LINES.map(l => [l, 0])) as Record<CostLine, number>
  const outside = { tax: 0, loan: 0, invest: 0 }
  let revenue = 0, stock = 0, unsorted = 0, counted = 0
  for (const r of rows) {
    if (r.type === 'transfer' || (r.currency ?? 'MYR') !== 'MYR') continue
    const amount = Number(r.amount)
    counted++
    if (r.type === 'income') {
      if (r.income_category === 'refund') stock -= amount              // a supplier paid back
      else if (isMoneyBack(r)) costs.other -= amount
      else if (r.income_category === 'tax_refund') outside.tax -= amount
      else if (!NOT_EARNED.has(r.income_category ?? '')) revenue += amount
      if (!r.income_category || r.income_category === 'other_income') unsorted++
      continue
    }
    const line = LINE[r.expense_category ?? ''] ?? 'other'
    if (line === 'stock') stock += amount
    else if (line === 'tax' || line === 'loan' || line === 'invest') outside[line] += amount
    else costs[line] += amount
    if (!r.expense_category || r.expense_category === 'other_expense') unsorted++
  }
  for (const l of COST_LINES) costs[l] = cents(costs[l])
  const gross = cents(revenue - stock)
  return {
    revenue: cents(revenue), stock: cents(stock), gross, costs, unsorted, rows: counted,
    net: cents(gross - COST_LINES.reduce((s, l) => s + costs[l], 0)),
    outside: { tax: cents(outside.tax), loan: cents(outside.loan), invest: cents(outside.invest) },
  }
}
