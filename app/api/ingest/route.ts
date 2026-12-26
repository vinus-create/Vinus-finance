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
  type ParseResult,
} from '@/lib/ai/parser'
import { sha256Hex, splitKnown } from '@/lib/utils/dedup'
import { last4, resolveAccountName, pickAccount, type AccountLite } from '@/lib/utils/account-alias'
import { asLastTime, normalizeStatementTransfers } from '@/lib/utils/transfer-match'
import { pdfWords } from '@/lib/utils/pdf-text'
import { readTng } from '@/lib/utils/tng'
import { readStatementText } from '@/lib/utils/statement-text'
import { readSheet } from '@/lib/utils/sheet-read'
import { loadBooks } from '@/lib/supabase/books'
import { todayMY } from '@/lib/utils/date'
import { bookAround, joinNew, loadMe } from '@/lib/utils/match-book'
import { enrichCategories } from '@/lib/utils/merchant-memory'
import { applyCategoryRules } from '@/lib/utils/category-rules'
import type { CandidateAccount } from '@/lib/types/ingest.types'
import { reconcile, holdingFromTrades } from '@/lib/utils/money'
import { must } from '@/lib/utils/must'
import { accountBooks, whose } from '@/lib/utils/books'
import { tidyKey } from '@/lib/utils/tidy'
import { alertOwner } from '@/lib/notifications/alert'
import { aiAllowed } from '@/lib/ai/limit'
import { getServerTranslations } from '@/lib/i18n/server'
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

export async function POST(request: NextRequest) {
  // Auth guard
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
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

  // The user's accounts — used for alias resolution, statement matching, dedup, and to know their own money
  const me = await loadMe(supabase, user.id)
  const accounts: AccountLite[] = me.accounts

  // ─── File gate: reject a statement file that was already imported ─────────
  let fileBuffer: Buffer | null = null
  let fileHash: string | null = null
  let fileName: string | null = null
  const isFileType = type === 'image' || type === 'pdf' || type === 'investment' || type === 'sheet'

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

  // A statement the computer can read by itself costs nothing and is proved to the sen; only the rest is for the AI
  let parseResult: ParseResult | null = null
  if (type === 'pdf' && fileBuffer && (formData.get('file') as File).type === 'application/pdf') {
    const pages = await pdfWords(fileBuffer), mine = me.accounts.map(a => last4(a.account_number)).filter(Boolean)
    const read = pages && (readTng(pages, todayMY()) ?? readStatementText(pages, todayMY(), mine))
    if (read) parseResult = { success: true, source: 'pdf', noAi: true, ...read }
  }
  // The Excel template, or a table a bank lets me download: never the AI
  if (type === 'sheet') {
    const { L } = await getServerTranslations()
    const no = (error: string) => NextResponse.json({ success: false, error }, { status: 422 })
    const [{ isBusiness }, { data: custom }] = await Promise.all([loadBooks(supabase, user.id), supabase.from('custom_categories').select('slug, label, kind').eq('user_id', user.id)])
    const read = fileBuffer && readSheet(fileBuffer, { today: todayMY(), account: name => pickAccount(name, accounts)?.name ?? null, custom: custom ?? [], isBusiness })
    if (!read) return no(L('这个表格里找不到日期和金额。请用我们的模板'))
    if (read.bad.length) return no(L('第 {rows} 行的日期或金额看不懂，请改好再上传', { rows: read.bad.slice(0, 12).join('、') }))
    if (read.unknown.length) return no(L('你没有叫「{names}」的户口。请改成名单里的名字，或先开这个户口', { names: read.unknown.slice(0, 5).join('、') }))
    if (read.noAccount) return no(L('请在第一笔写「我的户口」，下面的可以留空'))
    if (!read.rows.length) return no(L('表格里还没有填任何一笔'))
    parseResult = { success: true, source: 'text', noAi: true, transactions: read.rows }
  }
  if (!parseResult && !(await aiAllowed(user.id))) {
    const { L } = await getServerTranslations()
    return NextResponse.json({ success: false, error: L('今天读的单据太多了，请明天再试') }, { status: 429 })
  }

  // ─── Text ─────────────────────────────────────────────────
  if (parseResult) { /* read already */ }
  else if (type === 'text') {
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
    other_number?: string    // same bank, but the account on file ends in these digits
  }

  let detectedAccount: DetectedAccount | null = null
  let candidateAccount: CandidateAccount | null = null

  if (type === 'pdf' && parseResult.accountInfo) {
    const info = parseResult.accountInfo
    const printed = last4(info.account_number)
    const bankShort = info.bank_name.split(' ')[0]

    // The number decides. Without one: the full bank name first ("Maybank Islamic" must not match plain "Maybank"), then
    // its first word, and an account whose number is not known yet before one that has another number.
    const byNumber = me.accounts.filter(a => printed && last4(a.account_number) === printed)
    let match = byNumber.length === 1 ? byNumber[0] : null
    if (info.account_type === 'ewallet') match ??= me.accounts.find(a => a.id === pickAccount(info.bank_name, me.accounts)?.id) ?? null      // "Touch 'n Go" is "TNG eWallet"
    for (const list of [me.accounts.filter(a => !last4(a.account_number)), me.accounts]) for (const needle of [info.bank_name.toLowerCase(), bankShort.toLowerCase()].filter(Boolean)) {
      match ??= list.find(a => (a.institution ?? '').toLowerCase().includes(needle)) ?? list.find(a => a.name.toLowerCase().includes(needle)) ?? null
    }
    // Same bank, another number: perhaps a second account there. The user decides, both answers are offered.
    const another = !!match && !!printed && !!last4(match.account_number) && last4(match.account_number) !== printed

    if (match) {
      // NOTE: balance is no longer updated at parse time — the save step syncs
      // closing_balance AFTER inserting rows (the balance trigger fires there).
      detectedAccount = { id: match.id, name: match.name, institution: info.bank_name, last4: printed, closing_balance: info.closing_balance, statement_date: info.statement_date || null, was_created: false, ...(another && { other_number: last4(match.account_number) }) }
    }
    if (info.bank_name && (!match || another)) {
      // Account auto-discovery: offer to create this account on save
      const taken = me.all.some(a => a.name.toLowerCase() === info.bank_name.toLowerCase())
      candidateAccount = {
        suggested_name: taken && printed ? `${info.bank_name} ${printed}` : info.bank_name,
        institution: info.bank_name,
        last4: printed,
        account_type: info.account_type ?? 'bank',
        closing_balance: info.closing_balance,
        statement_date: info.statement_date || null,
      }
    }
  }

  // ─── Transfers on a statement: which end is THIS account, and is it really my own money? ───
  const stmtAccount = detectedAccount?.name ?? candidateAccount?.suggested_name ?? null
  const isIncomingTransfer = (t: ParsedTransaction) =>
    t.type === 'transfer' && !!stmtAccount && t.to_account_name === stmtAccount
  if (type === 'pdf' && stmtAccount) {
    normalizeStatementTransfers(parseResult.transactions, {
      account: stmtAccount, me, resolve: name => pickAccount(name, accounts)?.name ?? null,
      kind: accounts.find(a => a.name === stmtAccount)?.account_type ?? candidateAccount?.account_type,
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

  // The same line as last month goes where I put it last month
  const { data: past } = detectedAccount ? await must(supabase.from('transactions').select('type, account_name, to_account_name, ledger, merchant_name, description, income_category')
    .eq('user_id', user.id).eq('account_name', detectedAccount.name).order('transaction_date', { ascending: false }).order('id').limit(1000)) : { data: [] }
  if (stmtAccount) asLastTime(parseResult.transactions, past ?? [], stmtAccount, me)

  // Whose account is this? Used for both: each line goes where that merchant went last time, else where the AI thinks
  let suggestedLedger: 'personal' | 'business' | 'both' | null = type === 'sheet' ? 'both' : null      // the sheet says it line by line
  if (detectedAccount) {
    const { name } = detectedAccount
    const spent = (past ?? []).filter(p => p.type !== 'transfer'), books = accountBooks(me.all, spent)
    if (spent.length || me.all.some(a => a.name === name && whose(a))) suggestedLedger = books.isMixed(name) ? 'both' : books.isBusiness(name) ? 'business' : 'personal'
    if (suggestedLedger === 'both') {
      const before = new Map<string, 'personal' | 'business'>()
      for (const p of spent.reverse()) before.set(tidyKey(p), p.ledger)
      for (const t of parseResult.transactions) t.ledger = before.get(tidyKey(t)) ?? t.ledger
    }
  }

  // ─── Import batch + row-level dedup (statement uploads) ────
  let batchId: string | null = null
  let fresh: ParsedTransaction[] = parseResult.transactions
  let duplicates: ParsedTransaction[] = []
  let suspected: ParsedTransaction[] = []

  if (type === 'pdf' || type === 'image' || type === 'sheet') {
    const rows = parseResult.transactions.map(t => stmtAccount && !isIncomingTransfer(t) ? { ...t, account_name: stmtAccount } : t)   // where they will be booked
    const { fresh: unseen, known, alike } = await splitKnown(supabase, user.id, rows, type === 'pdf' ? stmtAccount : null)
    fresh = unseen
    duplicates = known.filter(t => t.reference_number)     // the bank's own number: certain
    suspected = [...known.filter(t => !t.reference_number), ...alike]     // same day, amount and words, or printed by another file too: the user may say otherwise

    // The other half is in the book already (bank A's statement came weeks ago): show the line as what it is
    for (const m of joinNew(fresh, await bookAround(supabase, user.id, fresh.map(t => t.transaction_date), me.all), type === 'pdf' ? stmtAccount : null, me)) {
      if (!m.old) continue
      for (const t of m.fresh) Object.assign(t, { type: 'transfer', expense_category: null, income_category: null, account_name: m.from, to_account_name: m.to, joins: m.old.transaction_date })
    }

    const info = type === 'pdf' ? parseResult.accountInfo : null
    const { data: batch } = await supabase.from('import_batches').insert({
      user_id: user.id,
      source_type: type === 'sheet' ? 'text' : type,      // typed by a person: the bank's statement still has to confirm it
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
  await enrichCategories(supabase, user.id, fresh, type !== 'sheet')
  for (const t of fresh) if (t.stall && t.expense_category === 'other_expense') t.expense_category = 'restaurant'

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
    noAi: parseResult.noAi,
  })
}
