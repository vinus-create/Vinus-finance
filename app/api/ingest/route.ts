import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  parseTextTransaction,
  parseImageTransaction,
  parsePDFTransaction,
  parseBankStatementImage,
  parseVoiceAudioTransaction,
  parseInvestmentStatement,
  cleanTrades,
  type ParsedTransaction,
} from '@/lib/ai/parser'
import { computeDedupHash, sha256Hex } from '@/lib/utils/dedup'
import { resolveAccountName, resolveAccount, type AccountLite } from '@/lib/utils/account-alias'
import { matchTransfersInBatch, normalizeStatementTransfers } from '@/lib/utils/transfer-match'
import { enrichCategories } from '@/lib/utils/merchant-memory'
import { applyCategoryRules } from '@/lib/utils/category-rules'
import type { CandidateAccount } from '@/lib/types/ingest.types'
import { reconcile, holdingFromTrades } from '@/lib/utils/money'
import { must } from '@/lib/utils/must'
import { alertOwner } from '@/lib/notifications/alert'
import { aiAllowed } from '@/lib/ai/limit'
import { getServerTranslations } from '@/lib/i18n/server'
import { selectIn } from '@/lib/utils/select-all'
import { MAX_UPLOAD, MAX_UPLOAD_MB } from '@/lib/utils/upload'

// ─── POST /api/ingest ─────────────────────────────────────────
// Accepts multipart/form-data with:
//   type:    'text' | 'voice' | 'image' | 'pdf' | 'investment'
//   content: string  (for text/voice)
//   file:    File    (for image/pdf/investment)
//   save:    'true'  (optional — persist to DB immediately, legacy path)
//   force:   'true'  (optional — re-import a file that was already imported)
//
// Returns: {
//   success, source,
//   transactions,        // rows classified as NEW (default import set)
//   duplicates,          // certain duplicates (reference number match) — auto-skipped
//   suspected,           // fuzzy duplicates (no ref) — default-skipped, user-overridable
//   batchId,             // import_batches row for this upload (file types)
//   detectedAccount,     // matched existing account (pdf statements)
//   candidateAccount,    // unmatched statement account — offer auto-create
// }
// ─────────────────────────────────────────────────────────────

interface ClassifiedRows {
  fresh: ParsedTransaction[]
  duplicates: ParsedTransaction[]
  suspected: ParsedTransaction[]
}

/**
 * Row-level dedup with the n-th occurrence rule: if the incoming batch has k
 * rows with an identical fingerprint and the DB already has m, only the first
 * max(0, k − m) are treated as new. This imports both of two identical
 * same-day kopitiam orders from the original statement, while skipping them
 * on an overlapping re-upload.
 */
async function classifyDuplicates(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  rows: ParsedTransaction[],
  effectiveAccount: (t: ParsedTransaction) => string,
): Promise<ClassifiedRows> {
  if (rows.length === 0) return { fresh: [], duplicates: [], suspected: [] }

  const hashes = rows.map(t => computeDedupHash(
    userId, effectiveAccount(t), t.transaction_date, t.type,
    t.amount, t.reference_number, t.description || null,
  ))

  const existing = await selectIn<{ dedup_hash: string | null }>(hashes, part => supabase
    .from('transactions')
    .select('dedup_hash')
    .eq('user_id', userId)
    .in('dedup_hash', part))

  const dbCount = new Map<string, number>()
  for (const r of existing) {
    if (r.dedup_hash) dbCount.set(r.dedup_hash, (dbCount.get(r.dedup_hash) ?? 0) + 1)
  }

  const seenIncoming = new Map<string, number>()
  const out: ClassifiedRows = { fresh: [], duplicates: [], suspected: [] }

  rows.forEach((t, i) => {
    const h = hashes[i]
    const nth = seenIncoming.get(h) ?? 0          // 0-based occurrence within this upload
    seenIncoming.set(h, nth + 1)
    const m = dbCount.get(h) ?? 0
    if (nth >= m) {
      // occurrences beyond the DB copy count are genuinely new
      out.fresh.push(t)
    } else if (t.reference_number) {
      out.duplicates.push(t)                      // certain duplicate (ref number matched)
    } else {
      out.suspected.push(t)                       // fuzzy duplicate — user may override
    }
  })

  return out
}

export async function POST(request: NextRequest) {
  // Auth guard
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
  }

  if (!(await aiAllowed(user.id))) {
    const { L } = await getServerTranslations()
    return NextResponse.json({ success: false, error: L('今天读的单据太多了，请明天再试') }, { status: 429 })
  }

  let formData: FormData
  try {
    formData = await request.formData()
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid form data' }, { status: 400 })
  }

  const type = (formData.get('type') as string) || 'text'
  const shouldSave = formData.get('save') === 'true'
  const force = formData.get('force') === 'true'

  // The user's accounts — used for alias resolution, statement matching, dedup
  const { data: accountRows } = await supabase
    .from('accounts')
    .select('id, name, institution, account_type, account_number')
    .eq('user_id', user.id)
    .eq('is_active', true)
  const accounts: AccountLite[] = (accountRows ?? []) as AccountLite[]

  // ─── File gate: reject a statement file that was already imported ─────────
  let fileBuffer: Buffer | null = null
  let fileHash: string | null = null
  let fileName: string | null = null
  const isFileType = type === 'image' || type === 'pdf' || type === 'investment'

  if (isFileType) {
    const file = formData.get('file') as File | null
    if (file && file.size > 0) {
      if (file.size > MAX_UPLOAD) {
        return NextResponse.json({ success: false, error: `File too large (max ${MAX_UPLOAD_MB} MB)` }, { status: 413 })
      }
      fileBuffer = Buffer.from(await file.arrayBuffer())
      fileHash = sha256Hex(fileBuffer)
      fileName = file.name || null

      if (!force) {
        const { data: dupBatch } = await supabase
          .from('import_batches')
          .select('id, file_name, created_at, inserted_rows')
          .eq('user_id', user.id)
          .eq('file_hash', fileHash)
          .eq('status', 'completed')
          .limit(1)
        if (dupBatch && dupBatch.length > 0) {
          return NextResponse.json({
            success: false,
            error: 'duplicate_file',
            duplicateBatch: dupBatch[0],
          }, { status: 409 })
        }
      }
    }
  }

  let parseResult

  // ─── Text ─────────────────────────────────────────────────
  if (type === 'text') {
    const content = formData.get('content') as string
    if (!content?.trim()) {
      return NextResponse.json({ success: false, error: 'content is required for text' }, { status: 400 })
    }
    parseResult = await parseTextTransaction(content.trim())
  }

  // ─── Voice: audio file → Gemini audio (handles Malaysian rojak)
  else if (type === 'voice') {
    const file = formData.get('file') as File | null
    if (file && file.size > 0) {
      if (file.size > MAX_UPLOAD) {
        return NextResponse.json({ success: false, error: `Audio too large (max ${MAX_UPLOAD_MB} MB)` }, { status: 413 })
      }
      const validAudioTypes = ['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/wav', 'audio/flac', 'audio/aac', 'audio/mpeg']
      const baseMime = file.type.split(';')[0].trim()
      if (!validAudioTypes.some(t => baseMime === t || file.type.startsWith(t))) {
        return NextResponse.json({ success: false, error: `Unsupported audio type: ${file.type}` }, { status: 400 })
      }
      const arrayBuffer = await file.arrayBuffer()
      const base64 = Buffer.from(arrayBuffer).toString('base64')
      parseResult = await parseVoiceAudioTransaction(base64, baseMime)
    } else {
      const content = formData.get('content') as string
      if (!content?.trim()) {
        return NextResponse.json({ success: false, error: 'content or file is required for voice' }, { status: 400 })
      }
      parseResult = await parseTextTransaction(content.trim())
    }
  }

  // ─── Image (receipt photo / screenshot) ──────────────────
  else if (type === 'image') {
    if (!fileBuffer) {
      return NextResponse.json({ success: false, error: 'file is required for image' }, { status: 400 })
    }
    const file = formData.get('file') as File
    const validTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']
    if (!validTypes.includes(file.type)) {
      return NextResponse.json({ success: false, error: 'Unsupported image type' }, { status: 400 })
    }
    parseResult = await parseImageTransaction(
      fileBuffer.toString('base64'),
      file.type as 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif'
    )
  }

  // ─── PDF / Statement Image (bank statement) ──────────────
  else if (type === 'pdf') {
    if (!fileBuffer) {
      return NextResponse.json({ success: false, error: 'file is required for pdf' }, { status: 400 })
    }
    const file = formData.get('file') as File
    const base64 = fileBuffer.toString('base64')
    if (file.type === 'image/jpeg' || file.type === 'image/jpg' || file.type === 'image/png') {
      parseResult = await parseBankStatementImage(base64, file.type === 'image/png' ? 'image/png' : 'image/jpeg')
    } else if (file.type === 'application/pdf') {
      parseResult = await parsePDFTransaction(base64)
    } else {
      return NextResponse.json({ success: false, error: 'File must be a PDF or image (JPG/PNG)' }, { status: 400 })
    }
  }

  // ─── Investment Statement (brokerage / unit trust PDF) ────
  else if (type === 'investment') {
    if (!fileBuffer) {
      return NextResponse.json({ success: false, error: 'file is required for investment' }, { status: 400 })
    }
    const file = formData.get('file') as File
    if (file.type !== 'application/pdf') {
      return NextResponse.json({ success: false, error: 'File must be a PDF' }, { status: 400 })
    }

    // Saving sends back the trades the user has just looked at; reading the file again could give others
    const reviewed = shouldSave ? formData.get('trades') : null
    const invResult = typeof reviewed === 'string'
      ? { success: true, trades: cleanTrades(JSON.parse(reviewed)), statementInfo: null, error: undefined }
      : await parseInvestmentStatement(fileBuffer.toString('base64'))
    if (!invResult.success) {
      await alertOwner('Reading an investment statement', invResult.error)
      return NextResponse.json({ success: false, error: invResult.error }, { status: 500 })
    }

    // Track this upload as an import batch
    let invBatchId: string | null = null
    {
      const { data: batch } = await supabase.from('import_batches').insert({
        user_id: user.id,
        source_type: 'investment',
        file_name: fileName,
        file_hash: fileHash,
        status: shouldSave ? 'completed' : 'pending',
        total_rows: invResult.trades.length,
        inserted_rows: shouldSave ? invResult.trades.length : 0,
      }).select('id').single()
      invBatchId = batch?.id ?? null
    }

    // Save trades to stock_trades + upsert holdings
    if (shouldSave && invResult.trades.length > 0) {
      const tradeRows = invResult.trades.map(t => ({
        user_id: user.id,
        ticker: t.ticker,
        company_name: t.company_name,
        trade_type: t.trade_type,
        shares: t.shares,
        price_per_share: t.price_per_share,
        total_amount: t.total_amount,
        fees: t.fees,
        trade_date: t.trade_date,
        notes: t.notes,
      }))
      const { error: tradeErr } = await supabase.from('stock_trades').insert(tradeRows)
      if (tradeErr) return NextResponse.json({ success: false, error: tradeErr.message }, { status: 500 })

      // Recalculate holdings per ticker (weighted average cost)
      const tickers = [...new Set(invResult.trades.map(t => t.ticker))]
      for (const ticker of tickers) {
        const { data: allTrades } = await supabase
          .from('stock_trades')
          .select('trade_type, shares, price_per_share, fees, trade_date')
          .eq('user_id', user.id)
          .eq('ticker', ticker)

        const { shares: totalShares, avgCost } = holdingFromTrades(allTrades ?? [])

        // Upsert holding
        const { data: existing } = await supabase
          .from('stock_holdings')
          .select('id')
          .eq('user_id', user.id)
          .eq('ticker', ticker)
          .single()

        if (existing) {
          await must(supabase.from('stock_holdings').update({
            shares: totalShares,
            avg_cost_price: avgCost,
            is_active: totalShares > 0,
            updated_at: new Date().toISOString(),
          }).eq('id', existing.id))
        } else if (totalShares > 0) {
          const trade = invResult.trades.find(t => t.ticker === ticker)
          await must(supabase.from('stock_holdings').insert({
            user_id: user.id,
            ticker,
            company_name: trade?.company_name ?? null,
            shares: totalShares,
            avg_cost_price: avgCost,
            currency: trade?.currency ?? 'USD',
            is_active: true,
          }))
        }
      }
    }

    return NextResponse.json({
      success: true,
      trades: invResult.trades,
      statementInfo: invResult.statementInfo,
      saved: shouldSave,
      batchId: invBatchId,
      source: 'investment',
    })
  }

  else {
    return NextResponse.json({ success: false, error: `Unknown type: ${type}` }, { status: 400 })
  }

  if (!parseResult.success) {
    await alertOwner(`Reading a ${type}`, parseResult.error)
    return NextResponse.json({ success: false, error: parseResult.error }, { status: 500 })
  }
  for (const t of parseResult.transactions) t.id = randomUUID()   // the row's id from here to the database, see /api/ingest/save

  // ─── Account alias resolution (text/voice/receipt) ────────
  // "tng" / "现金" / "mbb" → the user's real account names
  if (type === 'text' || type === 'voice' || type === 'image') {
    for (const t of parseResult.transactions) {
      t.account_name = resolveAccountName(t.account_name, accounts)
      if (t.to_account_name) t.to_account_name = resolveAccountName(t.to_account_name, accounts)
    }
  }

  // ─── Account auto-detect (PDF statements) ──────────────────
  interface DetectedAccount {
    id: string
    name: string
    institution: string
    last4: string
    closing_balance: number | null
    statement_date: string | null
    was_created: boolean
  }

  let detectedAccount: DetectedAccount | null = null
  let candidateAccount: CandidateAccount | null = null

  if (type === 'pdf' && parseResult.accountInfo) {
    const info = parseResult.accountInfo
    const last4 = info.account_number.replace(/\D/g, '').slice(-4)
    const bankShort = info.bank_name.split(' ')[0]

    let matchedId: string | null = null
    let matchedName: string | null = null

    if (last4) {
      const byNum = accounts.find(a => (a as AccountLite & { account_number?: string | null }).account_number === last4)
      if (byNum) { matchedId = byNum.id; matchedName = byNum.name }
    }
    // Full bank name first ("Maybank Islamic" must not match plain "Maybank"),
    // then fall back to the first word.
    if (!matchedId) {
      for (const needle of [info.bank_name.toLowerCase(), bankShort.toLowerCase()].filter(Boolean)) {
        const byBank = accounts.find(a => (a.institution ?? '').toLowerCase().includes(needle))
          ?? accounts.find(a => a.name.toLowerCase().includes(needle))
        if (byBank) { matchedId = byBank.id; matchedName = byBank.name; break }
      }
    }

    if (matchedId && matchedName) {
      // NOTE: balance is no longer updated at parse time — the save step syncs
      // closing_balance AFTER inserting rows (the balance trigger fires there).
      detectedAccount = { id: matchedId, name: matchedName, institution: info.bank_name, last4, closing_balance: info.closing_balance, statement_date: info.statement_date || null, was_created: false }
    } else if (info.bank_name) {
      // Account auto-discovery: offer to create this account on save
      candidateAccount = {
        suggested_name: info.bank_name,
        institution: info.bank_name,
        last4,
        account_type: info.account_type ?? 'bank',
        closing_balance: info.closing_balance,
        statement_date: info.statement_date || null,
      }
    }
  }

  // ─── Transfers on a statement: which leg is THIS account? ─────────────
  // (see normalizeStatementTransfers — fixes card payments becoming "UOB ONE → UOB ONE")
  const stmtAccount = detectedAccount?.name ?? candidateAccount?.suggested_name ?? null
  const isIncomingTransfer = (t: ParsedTransaction) =>
    t.type === 'transfer' && !!stmtAccount && t.to_account_name === stmtAccount
  if (type === 'pdf' && stmtAccount) {
    const cards = accounts.filter(a => a.account_type === 'credit_card')
    normalizeStatementTransfers(parseResult.transactions, {
      stmtAccount,
      stmtIsCard: accounts.find(a => a.name === stmtAccount)?.account_type === 'credit_card'
        || candidateAccount?.account_type === 'credit_card',
      accountNames: accounts.map(a => a.name),
      resolveCard: name => resolveAccount(name, cards)?.name ?? null,
    })
  }

  // Does the statement add up? Checked on the rows as printed, before rules and dedup touch them.
  const check = type === 'pdf' && stmtAccount && parseResult.accountInfo
    ? reconcile(parseResult.transactions, stmtAccount, parseResult.accountInfo.opening_balance, parseResult.accountInfo.closing_balance,
        parseResult.accountInfo.account_type === 'credit_card' || accounts.find(a => a.name === stmtAccount)?.account_type === 'credit_card')
    : null

  // User rules first (explicit intent wins); before dedup, because a rule can turn
  // a row into a transfer and the fingerprint includes the type.
  await applyCategoryRules(supabase, user.id, parseResult.transactions, stmtAccount)

  // Which book did this account's rows go to so far? (company account → business)
  let suggestedLedger: 'personal' | 'business' | null = null
  if (detectedAccount) {
    const { data: past } = await supabase.from('transactions').select('ledger')
      .eq('user_id', user.id).eq('account_name', detectedAccount.name)
      .order('transaction_date', { ascending: false }).limit(50)
    if (past?.length) {
      suggestedLedger = past.filter(p => p.ledger === 'business').length * 2 > past.length ? 'business' : 'personal'
    }
  }

  // ─── Import batch + row-level dedup (statement uploads) ────
  let batchId: string | null = null
  let fresh: ParsedTransaction[] = parseResult.transactions
  let duplicates: ParsedTransaction[] = []
  let suspected: ParsedTransaction[] = []

  if (type === 'pdf' || type === 'image') {
    const classified = await classifyDuplicates(
      supabase, user.id, parseResult.transactions,
      t => isIncomingTransfer(t) ? (t.account_name ?? '') : (detectedAccount?.name || t.account_name),
    )
    // Collapse own-account movement pairs (e.g. bank debit + wallet reload credit)
    fresh = matchTransfersInBatch(classified.fresh).rows
    duplicates = classified.duplicates
    suspected = classified.suspected

    const info = type === 'pdf' ? parseResult.accountInfo : null
    const { data: batch } = await supabase.from('import_batches').insert({
      user_id: user.id,
      source_type: type,
      file_name: fileName,
      file_hash: fileHash,
      statement_period_start: info?.statement_period_start ?? null,
      statement_period_end: info?.statement_period_end ?? null,
      account_id: detectedAccount?.id ?? null,
      status: 'pending',
      total_rows: parseResult.transactions.length,
      duplicate_rows: duplicates.length + suspected.length,
    }).select('id').single()
    batchId = batch?.id ?? null
    // How well the AI reads real statements: 0 = opening + rows = closing. Column from migration 005, without it this is a no-op error.
    if (batchId && check) await supabase.from('import_batches').update({ reconcile_diff: check.diff }).eq('id', batchId)
  }

  // ─── Merchant memory, then Gemini, for what is still uncategorised ───
  await enrichCategories(supabase, user.id, fresh)

  // ─── Optional: save transactions to DB (legacy immediate-save path) ───────
  let savedIds: string[] = []
  if (shouldSave && fresh.length > 0) {
    const rows = fresh
      .filter(t => t.amount > 0)
      .map((t: ParsedTransaction) => ({
        user_id: user.id,
        type: t.type,
        amount: t.amount,
        currency: t.currency,
        expense_category: t.expense_category,
        income_category: t.income_category,
        description: t.description || null,
        merchant_name: t.merchant_name || null,
        reference_number: t.reference_number,
        transaction_date: t.transaction_date,
        transaction_time: t.transaction_time ?? null,
        account_name: isIncomingTransfer(t) ? (t.account_name ?? '') : (detectedAccount?.name || t.account_name),
        to_account_name: t.type === 'transfer' ? (t.to_account_name ?? null) : null,
        ledger: t.ledger,
        is_tax_deductible: t.is_tax_deductible,
        import_batch_id: batchId,
      }))

    const { data: inserted, error: insertError } = await supabase
      .from('transactions').insert(rows).select('id')

    if (insertError) {
      console.error('[ingest] DB insert error:', insertError)
      if (batchId) await supabase.from('import_batches').update({ status: 'failed' }).eq('id', batchId)
      return NextResponse.json(
        { success: true, transactions: fresh, duplicates, suspected, saved: false, dbError: insertError.message, detectedAccount, candidateAccount, batchId },
        { status: 207 }
      )
    }
    savedIds = inserted?.map(r => r.id) ?? []
    if (batchId) {
      await supabase.from('import_batches')
        .update({ status: 'completed', inserted_rows: savedIds.length })
        .eq('id', batchId)
    }
  }

  return NextResponse.json({
    success: true,
    transactions: fresh,
    duplicates,
    suspected,
    source: parseResult.source,
    saved: shouldSave,
    savedIds,
    batchId,
    detectedAccount,
    candidateAccount,
    suggestedLedger,
    reconcile: check,
  })
}
