import type { SupabaseClient } from '@supabase/supabase-js'
import { calcPaymentSplit, advanceMonths } from './loan-math'

// ─────────────────────────────────────────────────────────────
// Loan payment auto-detection — when an imported bank-statement row
// is a loan installment, split it into principal + interest, persist
// the amortization row and decrement the loan's outstanding balance,
// so net worth tracks reality without any manual entry.
// ─────────────────────────────────────────────────────────────

const AMOUNT_TOLERANCE = 0.05 // ±5% of monthly_payment

export interface InsertedTxnLite {
  id: string
  type: string
  expense_category: string | null
  amount: number
  transaction_date: string
  description: string | null
  merchant_name: string | null
}

interface LoanLite {
  id: string
  name: string
  lender_name: string | null
  outstanding_balance: number
  principal_amount: number
  interest_rate: number
  monthly_payment: number
  tenure_months: number
  remaining_months: number | null
  next_payment_date: string | null
  start_date: string
  interest_method: string
}

/** How early an instalment may be paid and still count for the next due date. */
const EARLY_DAYS = 20

/**
 * Which loan does this row pay? next_payment_date is the anchor: whatever was due
 * before it is already inside outstanding_balance, so an older row (an old
 * statement, or one already typed in by hand) must not lower the loan again.
 * A row that names a loan or lender belongs to that loan, never to another one
 * that happens to have a similar instalment.
 */
export function pickLoan<L extends Pick<LoanLite, 'name' | 'lender_name' | 'monthly_payment' | 'next_payment_date'>>(
  t: Pick<InsertedTxnLite, 'amount' | 'transaction_date' | 'description' | 'merchant_name'>, loans: L[],
): L | null {
  const hay = `${t.description ?? ''} ${t.merchant_name ?? ''}`.toLowerCase()
  const named = loans.filter(l => [l.name, l.lender_name ?? ''].some(n => n.trim().length >= 4 && hay.includes(n.trim().toLowerCase())))
  const off = (l: L) => Math.abs(t.amount - l.monthly_payment) / l.monthly_payment
  const due = (l: L) => {
    if (!l.next_payment_date) return true
    const from = new Date(Date.parse(l.next_payment_date) - EARLY_DAYS * 86_400_000).toISOString().slice(0, 10)
    return t.transaction_date >= from
  }
  return (named.length ? named.filter(l => t.amount >= l.monthly_payment / 2) : loans.filter(l => off(l) <= AMOUNT_TOLERANCE))
    .filter(due).sort((a, b) => off(a) - off(b))[0] ?? null
}

/**
 * Detects loan installments among freshly inserted transactions and records
 * them in loan_payments (principal/interest split) + updates the loan.
 * Idempotent: loan_payments.transaction_id is UNIQUE — a re-processed
 * transaction is skipped, so re-imports never double-decrement a loan.
 */
export async function detectAndRecordLoanPayments(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any, any, any>,
  userId: string,
  inserted: InsertedTxnLite[],
): Promise<number> {
  const candidates = inserted.filter(t => t.type === 'expense' && t.expense_category === 'loan_repayment')
    .sort((a, b) => a.transaction_date.localeCompare(b.transaction_date))
  if (candidates.length === 0) return 0

  const { data: loanRows } = await supabase
    .from('loans')
    .select('id, name, lender_name, outstanding_balance, principal_amount, interest_rate, monthly_payment, tenure_months, remaining_months, next_payment_date, start_date, interest_method')
    .eq('user_id', userId)
    .eq('is_active', true)
  const loans = (loanRows ?? []) as LoanLite[]
  if (loans.length === 0) return 0

  let recorded = 0
  for (const t of candidates) {
    const loan = pickLoan(t, loans)
    if (!loan) continue

    const split = calcPaymentSplit(
      loan.outstanding_balance, loan.principal_amount, loan.interest_rate,
      t.amount, loan.tenure_months, loan.interest_method,
    )
    const balanceAfter = Math.max(0, loan.outstanding_balance - split.principal)

    // UNIQUE(transaction_id) makes this idempotent across re-imports
    const { error: payErr } = await supabase.from('loan_payments').insert({
      user_id: userId,
      loan_id: loan.id,
      transaction_id: t.id,
      payment_date: t.transaction_date,
      amount: t.amount,
      principal_component: split.principal,
      interest_component: split.interest,
      balance_after: balanceAfter,
      is_extra_payment: Math.abs(t.amount - loan.monthly_payment) / loan.monthly_payment > AMOUNT_TOLERANCE,
    })
    if (payErr) continue // duplicate transaction_id or other constraint — skip silently

    // a part payment lowers the balance but does not settle the month
    const full = t.amount >= loan.monthly_payment * (1 - AMOUNT_TOLERANCE)
    const remaining = Math.max(0, (loan.remaining_months ?? loan.tenure_months) - (full ? 1 : 0))
    const nextDate = full ? advanceMonths(loan.next_payment_date ?? loan.start_date, 1) : loan.next_payment_date
    const { error: loanErr } = await supabase.from('loans').update({
      outstanding_balance: balanceAfter,
      remaining_months: remaining,
      next_payment_date: nextDate,
      is_active: balanceAfter > 0,
      updated_at: new Date().toISOString(),
    }).eq('id', loan.id)
    if (loanErr) { await supabase.from('loan_payments').delete().eq('transaction_id', t.id); continue }   // both or neither

    // keep the in-memory copy current in case one import has several installments
    loan.outstanding_balance = balanceAfter
    loan.remaining_months = remaining
    loan.next_payment_date = nextDate
    recorded++
  }
  return recorded
}
