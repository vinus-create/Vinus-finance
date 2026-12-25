import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { computeDedupHash } from '@/lib/utils/dedup'
import { matchTransfersAgainstDb, type DbTxnLite } from '@/lib/utils/transfer-match'
import { detectAndRecordLoanPayments, type InsertedTxnLite } from '@/lib/utils/loan-payment-detect'
import { pickAccount, type AccountLite } from '@/lib/utils/account-alias'
import type { IngestSaveRequest, SaveTransactionRow } from '@/lib/types/ingest.types'
import { matchManualEntries, type ManualRow } from '@/lib/utils/manual-match'
import { selectIn } from '@/lib/utils/select-all'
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

  const { data: accountRows } = await supabase
    .from('accounts')
    .select('id, name, institution, account_type, is_active')
    .eq('user_id', user.id)
  const existingNames = new Set((accountRows ?? []).map(a => a.name.toLowerCase()))
  const createdAccounts: string[] = []

  // 0. Map AI-supplied names onto the user's ACTIVE accounts (only when there is
  //    exactly one confident match). Without this, "Touch n Go" kept landing in a
  //    deactivated auto-created account instead of "TNG eWallet", and those rows
  //    vanished from every account page.
  {
    const active = (accountRows ?? []).filter(a => a.is_active) as AccountLite[]
    const creating = body.createAccount?.suggested_name?.toLowerCase()
    const remap = (n: string | null | undefined) => {
      if (!n || n.toLowerCase() === creating) return n
      return pickAccount(n, active)?.name ?? n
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

  // 3. Dedup safety net (idempotency: double-tap save / re-submitted batch).
  //    Rows the user explicitly overrode are always inserted.
  const toInsert: SaveTransactionRow[] = []
  let incomingHashes: string[] = []
  let skippedDuplicates = 0
  {
    const hashes = rows.map(t => computeDedupHash(
      user.id, t.account_name, t.transaction_date, t.type,
      t.amount, t.reference_number ?? null, t.description || null,
    ))
    incomingHashes = hashes
    const existing = await selectIn<{ dedup_hash: string | null }>(hashes, part => supabase
      .from('transactions')
      .select('dedup_hash')
      .eq('user_id', user.id)
      .in('dedup_hash', part))
    const dbCount = new Map<string, number>()
    for (const r of existing) {
      if (r.dedup_hash) dbCount.set(r.dedup_hash, (dbCount.get(r.dedup_hash) ?? 0) + 1)
    }
    const seen = new Map<string, number>()
    rows.forEach((t, i) => {
      const h = hashes[i]
      const nth = seen.get(h) ?? 0
      seen.set(h, nth + 1)
      const m = dbCount.get(h) ?? 0
      if (t.is_duplicate_override || nth >= m) toInsert.push(t)
      else skippedDuplicates++
    })
  }

  // 3b. Cross-import transfer matching: an incoming leg may pair with a row
  //     imported earlier from the other account's statement. The existing row
  //     becomes the transfer (trigger re-balances), the incoming leg is dropped.
  let mergedTransfers = 0
  let mergedManual = 0
  let finalRows: SaveTransactionRow[] = toInsert
  {
    const dates = toInsert.map(t => t.transaction_date).filter(Boolean).sort()
    if (dates.length > 0) {
      const from = new Date(new Date(dates[0]).getTime() - 7 * 86_400_000).toISOString().slice(0, 10)
      const to = new Date(new Date(dates[dates.length - 1]).getTime() + 7 * 86_400_000).toISOString().slice(0, 10)
      const { data: recent } = await supabase
        .from('transactions')
        .select('id, type, amount, account_name, to_account_name, transaction_date, description, merchant_name, expense_category, income_category, import_batch_id, dedup_hash')
        .eq('user_id', user.id)
        .gte('transaction_date', from)
        .lte('transaction_date', to)

      // 3c. Typed in by hand (app or Telegram) and now printed on the statement: keep the typed
      //     row, move it to the bank's account and date, and do not insert it a second time.
      let pending = toInsert
      const mergedIds = new Set<string>()
      const stmt = body.statementSync?.account_name
        ? (await supabase.from('accounts').select('account_type, last_statement_date').eq('user_id', user.id).eq('name', body.statementSync.account_name).maybeSingle()).data
        : null
      if (stmt && body.statementSync) {
        const typed = matchManualEntries(toInsert.filter(t => !t.is_duplicate_override), (recent ?? []) as ManualRow[], {
          account: body.statementSync.account_name, accountIsCash: stmt.account_type === 'cash', lastStatementDate: stmt.last_statement_date, incomingHashes: new Set(incomingHashes),
        })
        const kept = new Set<SaveTransactionRow>(typed.rows)
        for (const m of typed.merges) {
          const { error } = await supabase.from('transactions').update({ ...m.patch, import_batch_id: body.batchId ?? null }).eq('id', m.id).eq('user_id', user.id)
          if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 })
          mergedManual++
          mergedIds.add(m.id)
        }
        pending = toInsert.filter(t => t.is_duplicate_override || kept.has(t))
      }
      const matched = matchTransfersAgainstDb(pending, ((recent ?? []) as DbTxnLite[]).filter(r => !mergedIds.has(r.id)))
      finalRows = matched.rows as SaveTransactionRow[]
      mergedTransfers = matched.droppedCount
      for (const c of matched.conversions) {
        await must(supabase.from('transactions').update({
          type: 'transfer',
          expense_category: null,
          income_category: null,
          account_name: c.account_name,
          to_account_name: c.to_account_name,
          is_tax_deductible: false,
        }).eq('id', c.id).eq('user_id', user.id))
      }
    }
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
    const { count } = await supabase.from('transactions').select('id', { count: 'exact', head: true }).eq('user_id', user.id).eq('import_batch_id', body.batchId)
    const { error } = await supabase.from('import_batches').update({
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
