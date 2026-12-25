import type { Say } from '@/lib/i18n/say'
import { isMoneyBack, type FlowRow } from './money'
import { isPlatformMoney, type ShopPart } from './shops'

// Profit and loss of the business book, on a cash basis: money counts on the day it moves.
// Tax, loan instalments and investments are not costs of running the shop, so they stand apart.
// Where HQ sent the shops' settlement, sales and platform costs come from there and the platforms' transfers to the
// bank are left out: they arrive after the fees, mixed with seller loans, and sometimes in the next month.

export interface PnlRow extends FlowRow { id?: string; description?: string | null; merchant_name?: string | null; expense_category?: string | null; transaction_date: string }
export const COST_LINES = ['fees', 'ads', 'shipping', 'adjust', 'staff', 'premises', 'professional', 'software', 'other'] as const
export type CostLine = typeof COST_LINES[number]
export const costNames = (L: Say): Record<CostLine, string> => ({
  fees: L('平台费'), ads: L('广告'), shipping: L('运费'), adjust: L('平台补贴、调整'), staff: L('员工'), premises: L('租金、水电、电话'), professional: L('会计、SSM'), software: L('软件订阅'), other: L('其他'),
})
export interface Pnl {
  revenue: number; stock: number; gross: number; costs: Record<CostLine, number>; net: number
  outside: { tax: number; loan: number; invest: number; borrowed: number }
  /** rows still in "other": the more of these, the less the lines above mean */
  unsorted: number
  rows: number
  /** no bank statement for this month yet: goods at cost instead of purchases, other bank costs missing */
  estimated: boolean
}

const LINE: Record<string, CostLine | 'stock' | 'tax' | 'loan' | 'invest'> = {
  stock_purchase: 'stock', advertising: 'ads', platform_fee: 'fees', shipping: 'shipping',
  staff_salary: 'staff', epf_kwsp: 'staff', socso_perkeso: 'staff',
  rent_mortgage: 'premises', electricity_tnb: 'premises', water_syabas: 'premises', internet_telco: 'premises',
  professional_fee: 'professional', subscription: 'software',
  income_tax: 'tax', loan_repayment: 'loan', investment: 'invest', savings: 'invest',
}
// money in that the shop did not earn
const NOT_EARNED = new Set(['tax_refund', 'epf_withdrawal', 'gift', 'prize', 'government_aid', 'capital_gain', 'salary', 'bonus', 'allowance'])

const cents = (n: number) => Math.round(n * 100) / 100

export function profitAndLoss(rows: PnlRow[], shops?: ShopPart): Pnl {
  const costs = Object.fromEntries(COST_LINES.map(l => [l, 0])) as Record<CostLine, number>
  const outside = { tax: 0, loan: 0, invest: 0, borrowed: 0 }
  let revenue = 0, stock = 0, unsorted = 0, counted = 0
  for (const r of rows) {
    if (r.type === 'transfer' || (r.currency ?? 'MYR') !== 'MYR') continue
    const amount = Number(r.amount)
    counted++
    if (r.type === 'income') {
      if (r.income_category === 'refund') stock -= amount              // a supplier paid back
      else if (isMoneyBack(r)) costs.other -= amount
      else if (r.income_category === 'tax_refund') outside.tax -= amount
      else if (shops && isPlatformMoney(r, shops)) continue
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
  for (const s of shops?.month.shops ?? []) {
    revenue += s.sales * s.rate
    costs.fees -= s.fees * s.rate
    costs.ads -= s.ads * s.rate
    costs.shipping -= s.shipping * s.rate
    costs.adjust -= s.other * s.rate
    const loan = (s.loan ?? 0) * s.rate
    if (loan > 0) outside.borrowed += loan
    else outside.loan -= loan
    counted++
  }
  if (shops?.waiting) stock = shops.month.goods ?? stock
  return finish({ revenue, stock, costs, outside, unsorted, rows: counted, estimated: !!shops?.waiting })
}

function finish(p: Omit<Pnl, 'gross' | 'net'>): Pnl {
  const costs = Object.fromEntries(COST_LINES.map(l => [l, cents(p.costs[l])])) as Record<CostLine, number>
  const outside = { tax: cents(p.outside.tax), loan: cents(p.outside.loan), invest: cents(p.outside.invest), borrowed: cents(p.outside.borrowed) }
  const revenue = cents(p.revenue), stock = cents(p.stock), gross = cents(revenue - stock)
  return { ...p, revenue, stock, gross, costs, outside, net: cents(gross - COST_LINES.reduce((s, l) => s + costs[l], 0)) }
}

/** Several months as one. */
export function addUp(months: Pnl[]): Pnl {
  const sum = (f: (p: Pnl) => number) => months.reduce((s, p) => s + f(p), 0)
  return finish({
    revenue: sum(p => p.revenue), stock: sum(p => p.stock), unsorted: sum(p => p.unsorted), rows: sum(p => p.rows), estimated: months.some(p => p.estimated),
    costs: Object.fromEntries(COST_LINES.map(l => [l, sum(p => p.costs[l])])) as Record<CostLine, number>,
    outside: { tax: sum(p => p.outside.tax), loan: sum(p => p.outside.loan), invest: sum(p => p.outside.invest), borrowed: sum(p => p.outside.borrowed) },
  })
}
