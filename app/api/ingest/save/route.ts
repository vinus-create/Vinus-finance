import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { computeDedupHash, splitKnown } from '@/lib/utils/dedup'
import { bookAround, joinNew, loadMe } from '@/lib/utils/match-book'
import { detectAndRecordLoanPayments, type InsertedTxnLite } from '@/lib/utils/loan-payment-detect'
import { pickAccount, type AccountLite } from '@/lib/utils/account-alias'
import type { IngestSaveRequest, SaveTransactionRow } from '@/lib/types/ingest.types'
import { matchManualEntries } from '@/lib/utils/manual-match'
import { must } from '@/lib/utils/must'
import { alertOwner } from '@/lib/notifications/alert'
import { getServerTranslations } from '@/lib/i18n/server'

// ─── POST /api/ingest/save ────────────────────────────────────
// Persists reviewed/edited parsed transactions. Single write path for the
// TransactionPreview UI so dedup, account auto-creation, batch bookkeeping
// and closing-balance sync all happen in one place.
//
// Body: IngestSaveRequest (JSON)
// Returns: { success, insertedIds, skippedDuplicates, createdAccounts, … }
//
// Safe to send twice: rows carry their own ids, and every later step only sets values.
// ─────────────────────────────────────────────────────────────

export async function POST(request: NextRequest) {
  try {
    return await save(request)
  } catch (e) {
    await alertOwner('Saving an import', e)
    return NextResponse.json({ success: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 })
  }
}

const isId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v)

async function save(request: NextRequest) {
  const { L } = await getServerTranslations()
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
  }

  let body: IngestSaveRequest
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid JSON body' }, { status: 400 })
  }

  const rows = (body.transactions ?? []).filter(t => t && t.amount > 0)
  if (rows.length === 0) {
    return NextResponse.json({ success: false, error: 'No transactions to save' }, { status: 400 })
  }

  const me = await loadMe(supabase, user.id)
  const statement = body.statementSync?.account_name || null
  const existingNames = new Set(me.all.map(a => a.name.toLowerCase()))
  const createdAccounts: string[] = []

  // 0. Map AI-supplied names onto the user's ACTIVE accounts (only when there is
  //    exactly one confident match). Without this, "Touch n Go" kept landing in a
  //    deactivated auto-created account instead of "TNG eWallet", and those rows
  //    vanished from every account page.
  {
    const active: AccountLite[] = me.accounts
    const creating = body.createAccount?.suggested_name?.toLowerCase()
    const remap = (n: string | null | undefined) => {
      if (!n || n.toLowerCase() === creating) return n
      return pickAccount(n, active)?.name ?? n
    }
    // The other end of a statement's transfer is an account of mine or nothing: a bank's name on a line does not open an account
    const live = new Set([...active.map(a => a.name), ...(body.createAccount ? [body.createAccount.suggested_name] : [])])
    if (statement) for (const t of rows) if (t.type === 'transfer') {
      if (t.to_account_name && !live.has(remap(t.to_account_name)!)) t.to_account_name = null
      if (t.account_name && !live.has(remap(t.account_name)!)) t.account_name = ''
    }
    for (const t of rows) {
      t.account_name = remap(t.account_name) ?? t.account_name
      if (t.type === 'transfer') t.to_account_name = remap(t.to_account_name) ?? t.to_account_name
    }
  }

  // 1. Confirmed account auto-discovery (from a parsed statement header)
  if (body.createAccount && !existingNames.has(body.createAccount.suggested_name.toLowerCase())) {
    const c = body.createAccount
    const { error: acctErr } = await supabase.from('accounts').insert({
      user_id: user.id,
      name: c.suggested_name,
      account_type: c.account_type === 'credit_card' ? 'credit_card' : c.account_type === 'ewallet' ? 'ewallet' : 'bank',
      institution: c.institution || null,
      account_number: c.last4 || null,
      balance: 0,                       // closing-balance sync below sets the real figure
      currency: 'MYR',
      is_active: true,
      include_in_net_worth: true,
      auto_created: true,
    })
    if (!acctErr) {
      existingNames.add(c.suggested_name.toLowerCase())
      createdAccounts.push(c.suggested_name)
    }
  }

  // 2. Create any other unknown account names referenced by the rows
  const referenced = new Set<string>()
  for (const t of rows) {
    if (t.account_name) referenced.add(t.account_name)
    if (t.type === 'transfer' && t.to_account_name) referenced.add(t.to_account_name)
  }
  for (const name of referenced) {
    if (!name || existingNames.has(name.toLowerCase())) continue
    const lower = name.toLowerCase()
    const typeGuess =
      lower.includes('cash') || lower.includes('现金') || lower.includes('tunai') ? 'cash'
      : /tng|touch|grabpay|shopeepay|boost|bigpay|mae/.test(lower) ? 'ewallet'
      : /card|kad|kredit|credit/.test(lower) ? 'credit_card'
      : 'bank'
    const { error: e } = await supabase.from('accounts').insert({
      user_id: user.id, name, account_type: typeGuess, balance: 0,
      currency: 'MYR', is_active: true, include_in_net_worth: true, auto_created: true,
    })
    if (!e) { existingNames.add(lower); createdAccounts.push(name) }
  }

  // 3. Dedup safety net (the same statement saved from two tabs, or one that overlaps the last one).
  //    Rows the user explicitly overrode are always inserted.
  const { fresh: toInsert, known, alike } = await splitKnown(supabase, user.id, rows.filter(t => !t.is_duplicate_override), statement)
  let skippedDuplicates = known.length + alike.length
  toInsert.push(...rows.filter(t => t.is_duplicate_override))

  // 3b. Is a line the other half of something that is in the book already?
  let mergedTransfers = 0
  let mergedManual = 0
  let finalRows: SaveTransactionRow[] = toInsert
  if (toInsert.length > 0) {
    let book = await bookAround(supabase, user.id, toInsert.map(t => t.transaction_date), me.all)

    // Typed in by hand, sent to Telegram or read from a receipt, and now printed on the statement: keep the typed
    // row, move it to the bank's account and date, and do not insert it a second time.
    const stmt = me.all.find(a => a.is_active && a.name === statement)
    if (statement && stmt) {
      const incomingHashes = new Set(rows.map(t => computeDedupHash(user.id, t.account_name, t.transaction_date, t.type, t.amount, t.reference_number ?? null, t.description || null)))
      const typed = matchManualEntries(toInsert.filter(t => !t.is_duplicate_override), book, {
        account: statement, accountIsCash: stmt.account_type === 'cash', lastStatementDate: stmt.last_statement_date, incomingHashes,
      })
      for (const m of typed.merges) {
        await must(supabase.from('transactions').update({ ...m.patch, import_batch_id: body.batchId ?? null }).eq('id', m.id).eq('user_id', user.id))
        mergedManual++
      }
      const kept = new Set(typed.rows), merged = new Set(typed.merges.map(m => m.id))
      finalRows = toInsert.filter(t => t.is_duplicate_override || kept.has(t))
      book = book.filter(r => !merged.has(r.id))
    }

    // Bank A says "out", bank B says "in": one movement, one row. The row in the book becomes the transfer (the
    // trigger puts the balances right) and the new line is not inserted.
    const gone = new Set<SaveTransactionRow>()
    for (const m of joinNew(finalRows, book, statement, me)) {
      const transfer = { type: 'transfer' as const, expense_category: null, income_category: null, account_name: m.from, to_account_name: m.to, is_tax_deductible: false }
      const [line, ...rest] = m.fresh
      if (m.old) {
        // a typed row takes the bank's words, so the same statement imported again finds it
        const printed = !m.old.printedOn && statement ? { transaction_date: line.transaction_date, description: line.description || m.old.description, reference_number: line.reference_number ?? null, import_batch_id: body.batchId ?? null } : {}
        await must(supabase.from('transactions').update({ ...transfer, ...printed }).eq('id', m.old.id).eq('user_id', user.id))
        gone.add(line)
      } else Object.assign(line, transfer)
      for (const t of rest) gone.add(t)
      mergedTransfers++
    }
    finalRows = finalRows.filter(t => !gone.has(t))
  }

  // 4. Insert — the DB trigger applies all balance effects (incl. transfers).
  //    Every row carries the id it got when the file was read, so the same save sent
  //    twice (bad connection, two taps) meets the primary key instead of booking again.
  let inserted: InsertedTxnLite[] = []
  if (finalRows.length > 0) {
    const { data, error } = await supabase
      .from('transactions')
      .upsert(finalRows.map(t => ({
        id: isId(t.id) ? t.id : randomUUID(),
        user_id: user.id,
        type: t.type,
        amount: t.amount,
        currency: t.currency || 'MYR',
        expense_category: t.type === 'expense' ? t.expense_category : null,
        income_category: t.type === 'income' ? t.income_category : null,
        description: t.description || null,
        merchant_name: t.merchant_name || null,
        reference_number: t.reference_number ?? null,
        transaction_date: t.transaction_date,
        transaction_time: t.transaction_time ?? null,
        // transfers may have an unknown source ("") — never invent 'Cash' for them
        account_name: t.type === 'transfer' ? (t.account_name ?? '') : (t.account_name || 'Cash'),
        to_account_name: t.type === 'transfer' ? (t.to_account_name ?? null) : null,
        ledger: t.ledger === 'business' ? 'business' : 'personal',
        is_tax_deductible: t.is_tax_deductible === true,
        import_batch_id: body.batchId ?? null,
        is_duplicate_override: t.is_duplicate_override === true,
      })), { onConflict: 'id', ignoreDuplicates: true })
      .select('id, type, expense_category, amount, transaction_date, description, merchant_name')
    if (error) {
      if (body.batchId) await supabase.from('import_batches').update({ status: 'failed' }).eq('id', body.batchId).eq('user_id', user.id)
      throw new Error(error.message)
    }
    inserted = (data ?? []) as InsertedTxnLite[]
    skippedDuplicates += finalRows.length - inserted.length
  }
  const insertedIds = inserted.map(r => r.id)

  // 5. Batch bookkeeping. Counted in the database, so a second attempt never writes 0 over the first one
  if (body.batchId) {
    const [{ count }, whose] = await Promise.all([
      supabase.from('transactions').select('id', { count: 'exact', head: true }).eq('user_id', user.id).eq('import_batch_id', body.batchId),
      statement ? supabase.from('accounts').select('id').eq('user_id', user.id).eq('name', statement).eq('is_active', true).maybeSingle() : null,
    ])
    const { error } = await supabase.from('import_batches').update({
      ...(whose?.data && { account_id: whose.data.id }),      // the account it was saved to: just created, or picked by hand
      status: 'completed',
      inserted_rows: count ?? insertedIds.length,
      duplicate_rows: skippedDuplicates,
      overridden_rows: finalRows.filter(t => t.is_duplicate_override).length,
    }).eq('id', body.batchId).eq('user_id', user.id)
    if (error) console.error('[ingest/save] batch not marked:', error.message)
  }

  // 6. Closing-balance sync — AFTER inserts so the statement snapshot wins,
  //    and only when this statement is newer than the last one imported.
  let warning: string | undefined
  if (body.statementSync?.account_name && body.statementSync.closing_balance !== null) {
    const s = body.statementSync
    const closingBalance: number = body.statementSync.closing_balance
    const { data: acct } = await supabase
      .from('accounts')
      .select('id, last_statement_date, account_type')
      .eq('user_id', user.id)
      .eq('name', s.account_name)
      .eq('is_active', true)   // a switched-off account may still have the same name
      .maybeSingle()
    if (acct) {
      // A statement with no readable date must NEVER override the balance —
      // page screenshots often parse closing_balance as 0 with a null date,
      // which zeroed real balances (2026-07-03 incident).
      const newer = !!s.statement_date
        && (!acct.last_statement_date || s.statement_date > acct.last_statement_date)
      if (newer) {
        // A credit-card statement prints what you OWE as a positive number.
        // Store it negative so every consumer (net worth, assets/liabilities)
        // reads it as debt, matching the balance trigger's bank semantics.
        const signed = acct.account_type === 'credit_card'
          ? -Math.abs(closingBalance)
          : closingBalance
        const { error } = await supabase.from('accounts').update({
          balance: signed,
          last_statement_date: s.statement_date ?? acct.last_statement_date,
          updated_at: new Date().toISOString(),
        }).eq('id', acct.id)
        if (error) warning = (await getServerTranslations()).L(L('交易存好了，但户口余额没有更新，请再导入一次这份对账单'))
      }
    }
  }

  // The statement prints the account's number: keep its last four digits, they recognise the next statement and transfers to it
  const last4 = body.statementSync?.last4 ?? ''
  if (statement && /^\d{4}$/.test(last4)) {
    const acct = me.all.find(a => a.is_active && a.name === statement)
    if (acct && !acct.account_number) await must(supabase.from('accounts').update({ account_number: last4 }).eq('id', acct.id).eq('user_id', user.id))
  }

  // 7. Loan installments → amortization split (principal/interest), loan
  //    balance decremented; idempotent via loan_payments.transaction_id UNIQUE
  let loanPaymentsRecorded = 0
  try {
    loanPaymentsRecorded = await detectAndRecordLoanPayments(supabase, user.id, inserted)
  } catch (e) {
    await alertOwner('Loan payments of an import', e)
  }

  return NextResponse.json({
    success: true,
    insertedIds,
    skippedDuplicates,
    mergedTransfers,
    mergedManual,
    createdAccounts,
    loanPaymentsRecorded,
    warning,
  })
}
