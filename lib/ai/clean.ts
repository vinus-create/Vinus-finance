import type { ExpenseCategory, IncomeCategory, TransactionType, LedgerType } from '@/lib/types/app.types'
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES } from '@/lib/constants/categories'
import { todayMY } from '@/lib/utils/date'

// What the AI answered, turned into rows this app can trust. No network here, so logic.test.mjs can feed it nonsense.

// ─── Output Schema ─────────────────────────────────────────────

export interface ParsedTransaction {
  id?: string                       // given by /api/ingest and kept as the row's id, so saving twice cannot book twice
  type: TransactionType
  amount: number
  currency: string
  expense_category: ExpenseCategory | null
  income_category: IncomeCategory | null
  description: string
  merchant_name: string | null
  reference_number: string | null   // bank ref / receipt no / order ID (dedup key)
  transaction_date: string
  date_unknown?: boolean             // the paper shows no readable date: today is only a placeholder, the user has to choose
  transaction_time?: string | null   // HH:MM (24h) if available on statement, else null
  account_name: string
  to_account_name?: string | null   // for internal transfers only
  joins?: string                    // the day its other half was booked, from the other account's statement
  ledger: LedgerType
  is_tax_deductible: boolean
  confidence: number
  stall?: true                      // a few ringgit by QR to a person's name: nearly always food, when nothing better is known
}

// ─── Investment Statement Types ──────────────────────────────
export interface ParsedStockTrade {
  ticker: string
  company_name: string | null
  trade_type: 'buy' | 'sell'
  shares: number
  price_per_share: number
  total_amount: number
  fees: number
  trade_date: string
  currency: string
  notes: string | null
}

export interface InvestmentStatementInfo {
  broker_name: string
  account_holder: string
  account_number: string
  statement_date: string
  currency: string
  total_value: number | null
}

export interface InvestmentParseResult {
  success: boolean
  trades: ParsedStockTrade[]
  statementInfo: InvestmentStatementInfo | null
  error?: string
}

export interface StatementAccountInfo {
  bank_name: string
  account_number: string        // full account number as printed
  account_holder: string
  account_type: 'bank' | 'ewallet' | 'credit_card'
  opening_balance: number | null
  closing_balance: number | null
  statement_period_start: string | null
  statement_period_end: string | null
  statement_date: string
  currency: string
}

export interface ParseResult {
  success: boolean
  transactions: ParsedTransaction[]
  source: 'text' | 'voice' | 'image' | 'pdf'
  accountInfo?: StatementAccountInfo | null
  noAi?: true                       // read by the computer from the text in the file
  error?: string
}


/** Parses a JSON answer, with or without the ``` around it that some models add. */
export const readJson = (text: string) => JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, ''))

const real = (y: number, m: number, d: number) => {
  const t = new Date(Date.UTC(y, m - 1, d))
  return y >= 2000 && y < 2100 && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null
}
/** "2026-03-16", "16/03/2026" and the mixed-up "2026-16-03" are one day; anything else is null. */
export function readDate(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:T|\s|$)/.exec(v.trim())
  if (iso) { const [y, a, b] = iso.slice(1).map(Number); return real(y, a, b) ?? real(y, b, a) }
  const my = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(v.trim())
  return my ? real(Number(my[3]), Number(my[2]), Number(my[1])) : null
}
/** Always positive: the direction is in `type`. 0 = could not be read. */
export function readAmount(v: unknown): number {
  const n = Math.abs(typeof v === 'string' ? parseFloat(v.replace(/[^\d.-]/g, '')) : Number(v))
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0
}

// ─── Validation & Sanitisation ────────────────────────────────

// One list (lib/constants/categories.ts): hand-copied whitelists here had lost
// 'household' and 'furniture', so correct AI answers were saved as "other".
const VALID_EXPENSE_CATEGORIES = new Set<string>([...EXPENSE_CATEGORIES.map(c => c.value), 'lazada'])
const VALID_INCOME_CATEGORIES = new Set<string>(INCOME_CATEGORIES.map(c => c.value))

// Income categories that signal a business transaction
const BUSINESS_INCOME_CATEGORIES = new Set([
  'business_income', 'marketplace_payout', 'sales', 'service_income', 'commission', 'rental_income', 'freelance',
])


/** paper: a receipt or a statement, where a missing date is a question for the user and not simply today */
export function cleanTransaction(raw: Record<string, unknown>, paper: boolean): ParsedTransaction {
  // mamak retired 2026-07 — everything eats under 'restaurant' now
  const expense = raw.expense_category === 'mamak' ? 'restaurant' : raw.expense_category as string
  const type = (['income', 'expense', 'transfer'].includes(raw.type as string) ? raw.type : 'expense') as TransactionType
  const expense_category = type !== 'expense' ? null : VALID_EXPENSE_CATEGORIES.has(expense) ? expense as ExpenseCategory : 'other_expense'
  const income_category = type !== 'income' ? null : VALID_INCOME_CATEGORIES.has(raw.income_category as string) ? raw.income_category as IncomeCategory : 'other_income'
  const date = readDate(raw.transaction_date)
  const ref = typeof raw.reference_number === 'string' ? raw.reference_number.trim() : ''

  return {
    type,
    amount: readAmount(raw.amount),
    currency: typeof raw.currency === 'string' ? raw.currency : 'MYR',
    expense_category,
    income_category,
    description: typeof raw.description === 'string' ? raw.description.slice(0, 120) : '',
    merchant_name: typeof raw.merchant_name === 'string' ? raw.merchant_name : null,
    reference_number: ref !== '' ? ref.slice(0, 64) : null,
    transaction_date: date ?? todayMY(),
    ...(paper && !date && { date_unknown: true }),
    transaction_time: typeof raw.transaction_time === 'string' && /^([01]\d|2[0-3]):[0-5]\d/.test(raw.transaction_time)
      ? raw.transaction_time.slice(0, 5)
      : null,
    account_name: typeof raw.account_name === 'string' ? raw.account_name : 'Cash',
    to_account_name: type === 'transfer' && typeof raw.to_account_name === 'string' && raw.to_account_name.trim() !== ''
      ? raw.to_account_name.trim()
      : null,
    // business income is business even when the AI forgot to say so
    ledger: raw.ledger === 'business' || (income_category && BUSINESS_INCOME_CATEGORIES.has(income_category)) ? 'business' : 'personal' as LedgerType,
    is_tax_deductible: raw.is_tax_deductible === true,
    confidence: typeof raw.confidence === 'number' ? raw.confidence : 0.7,
  }
}

export const readTransactions = (text: string, paper: boolean): ParsedTransaction[] =>
  [readJson(text)].flat().map(item => cleanTransaction(item as Record<string, unknown>, paper))

/** "BEGINNING BALANCE" & co. are statement lines, not money moving. */
export function isBalanceLine(t: Pick<ParsedTransaction, 'description' | 'merchant_name'>): boolean {
  return /^\W*((beginning|opening|closing|ending|previous|brought forward)\s+balance|balance\s+(b|c)\/?f|baki\s+(awal|akhir|permulaan))\W*$/i
    .test((t.description || t.merchant_name || '').trim())
}


const shift = (day: string, n: number) => new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10)

/** Parse the bank-statement response which returns { account_info, transactions } */
export function readStatement(text: string): { transactions: ParsedTransaction[]; accountInfo: StatementAccountInfo | null } {
  const parsed = readJson(text)
  const list: unknown[] = Array.isArray(parsed) ? parsed : Array.isArray(parsed.transactions) ? parsed.transactions : []   // a plain array: the AI left the header out
  const transactions = list.map(item => cleanTransaction(item as Record<string, unknown>, true)).filter(t => !isBalanceLine(t))

  const ai = Array.isArray(parsed) ? undefined : parsed.account_info as Record<string, unknown> | undefined
  if (!ai) return { transactions, accountInfo: null }
  const text_ = (v: unknown) => typeof v === 'string' ? v.trim() : ''
  const accountInfo: StatementAccountInfo = {
    bank_name:       text_(ai.bank_name),
    account_number:  text_(ai.account_number),
    account_holder:  text_(ai.account_holder),
    account_type:    ai.account_type === 'ewallet' || ai.account_type === 'credit_card' ? ai.account_type : 'bank',
    opening_balance: typeof ai.opening_balance === 'number' ? ai.opening_balance : null,
    closing_balance: typeof ai.closing_balance === 'number' ? ai.closing_balance : null,
    statement_period_start: readDate(ai.statement_period_start),
    statement_period_end:   readDate(ai.statement_period_end),
    statement_date:  readDate(ai.statement_date) ?? '',
    currency:        text_(ai.currency) || 'MYR',
  }
  // 3 December on a statement for March is the 12th of March read the wrong way round. A card statement
  // may start with purchases from weeks before, so there is room on that side.
  const { statement_period_start: from, statement_period_end: to } = accountInfo
  if (from && to && from <= to) for (const t of transactions) if (t.transaction_date < shift(from, -45) || t.transaction_date > shift(to, 5)) t.date_unknown = true
  return { transactions, accountInfo }
}

export function readInvestment(text: string): { trades: ParsedStockTrade[]; statementInfo: InvestmentStatementInfo | null } {
  const parsed = readJson(text)

  const ai = parsed.statement_info as Record<string, unknown> | undefined
  const statementInfo: InvestmentStatementInfo | null = ai ? {
    broker_name:     typeof ai.broker_name === 'string'     ? ai.broker_name     : '',
    account_holder:  typeof ai.account_holder === 'string'  ? ai.account_holder  : '',
    account_number:  typeof ai.account_number === 'string'  ? ai.account_number  : '',
    statement_date:  typeof ai.statement_date === 'string'  ? ai.statement_date  : '',
    currency:        typeof ai.currency === 'string'         ? ai.currency         : 'USD',
    total_value:     typeof ai.total_value === 'number'      ? ai.total_value      : null,
  } : null

  return { trades: cleanTrades(parsed.trades), statementInfo }
}

export function cleanTrades(raw: unknown): ParsedStockTrade[] {
  return (Array.isArray(raw) ? raw as Array<Record<string, unknown>> : []).map((r): ParsedStockTrade => ({
    ticker:          typeof r.ticker === 'string' ? r.ticker.toUpperCase().trim() : 'UNKNOWN',
    company_name:    typeof r.company_name === 'string' ? r.company_name : null,
    trade_type:      r.trade_type === 'sell' ? 'sell' : 'buy',
    shares:          typeof r.shares === 'number' && r.shares > 0 ? r.shares : 0,
    price_per_share: typeof r.price_per_share === 'number' ? r.price_per_share : 0,
    total_amount:    typeof r.total_amount === 'number' ? r.total_amount : 0,
    fees:            typeof r.fees === 'number' ? r.fees : 0,
    trade_date:      readDate(r.trade_date) ?? todayMY(),
    currency:        typeof r.currency === 'string' ? r.currency : 'USD',
    notes:           typeof r.notes === 'string' ? r.notes : null,
  })).filter(t => t.shares > 0)
}
