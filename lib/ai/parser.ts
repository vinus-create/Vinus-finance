import { askGemini } from './gemini'
import { rateToMYR } from '@/lib/utils/fx'
import { buildTextPrompt, buildImagePrompt, buildBankStatementPrompt, buildVoiceAudioPrompt, buildInvestmentStatementPrompt } from './prompts'
import { readInvestment, readStatement, readTransactions, type InvestmentParseResult, type ParsedTransaction, type ParseResult, type StatementAccountInfo } from './clean'

export { cleanTrades } from './clean'
export type { ParsedTransaction, ParsedStockTrade, InvestmentStatementInfo, StatementAccountInfo, ParseResult } from './clean'

// ─── Currency normalisation ───────────────────────────────────
// Every account is MYR and the balance trigger adds/subtracts raw amounts, so a
// foreign-currency row must be converted BEFORE it is saved — otherwise USD 20
// would move a MYR balance by 20. Original amount + rate kept in description.
// If no rate is available the row keeps its currency, so it stays visible
// (UI shows the code, totals exclude it) instead of being silently wrong.
async function toMYR(txns: ParsedTransaction[]): Promise<ParsedTransaction[]> {
  for (const t of txns) {
    const cur = (t.currency || 'MYR').trim().toUpperCase()
    if (cur === 'MYR' || cur === 'RM') { t.currency = 'MYR'; continue }
    const rate = await rateToMYR(cur)
    if (!rate) { t.currency = cur; continue }
    const note = `${cur} ${t.amount.toFixed(2)} @ ${rate.toFixed(4)}`
    t.amount = Math.round(t.amount * rate * 100) / 100
    t.currency = 'MYR'
    t.description = t.description ? `${t.description} (${note})` : note
  }
  return txns
}

export async function parseTextTransaction(input: string): Promise<ParseResult> {
  try {
    const transactions = readTransactions(await askGemini(buildTextPrompt(input)), false)
    return { success: true, transactions: await toMYR(transactions), source: 'text' }
  } catch (err) {
    console.error('[parseTextTransaction]', err)
    return { success: false, transactions: [], source: 'text', error: String(err) }
  }
}

export async function parseImageTransaction(
  base64Data: string,
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif' = 'image/jpeg',
  model?: string,
): Promise<ParseResult> {
  try {
    const transactions = readTransactions(await askGemini([
      { text: buildImagePrompt() },
      { inlineData: { mimeType, data: base64Data } },
    ], { tier: 'hq', model }), true)
    return { success: true, transactions: await toMYR(transactions), source: 'image' }
  } catch (err) {
    console.error('[parseImageTransaction]', err)
    return { success: false, transactions: [], source: 'image', error: String(err) }
  }
}

/** Parse a recorded voice audio clip — handles Malaysian rojak code-switching */
export async function parseVoiceAudioTransaction(
  base64Data: string,
  mimeType: string,
): Promise<ParseResult> {
  try {
    const transactions = readTransactions(await askGemini([
      { text: buildVoiceAudioPrompt() },
      { inlineData: { mimeType, data: base64Data } },
    ], { tier: 'hq' }), false)
    return { success: true, transactions: await toMYR(transactions), source: 'voice' }
  } catch (err) {
    console.error('[parseVoiceAudioTransaction]', err)
    return { success: false, transactions: [], source: 'voice', error: String(err) }
  }
}

// Long statements get split so Gemini never silently drops rows on big PDFs.
const PDF_CHUNK_THRESHOLD = 8   // split when statement has more pages than this
const PDF_CHUNK_SIZE = 6        // pages per Gemini call (no overlap)

async function parsePDFSingle(
  base64Data: string,
  chunk?: { index: number; total: number },
  model?: string,
): Promise<{ transactions: ParsedTransaction[]; accountInfo: StatementAccountInfo | null }> {
  return readStatement(await askGemini([
    { text: buildBankStatementPrompt(chunk) },
    { inlineData: { mimeType: 'application/pdf', data: base64Data } },
  ], { model }))
}

export async function parsePDFTransaction(base64Data: string, model?: string): Promise<ParseResult> {
  try {
    // Page count check — fall back to single-shot if pdf-lib can't read it
    let pageCount = 0
    let srcDoc: import('pdf-lib').PDFDocument | null = null
    try {
      const { PDFDocument } = await import('pdf-lib')
      srcDoc = await PDFDocument.load(Buffer.from(base64Data, 'base64'), { ignoreEncryption: true })
      pageCount = srcDoc.getPageCount()
    } catch {
      srcDoc = null
    }

    if (!srcDoc || pageCount <= PDF_CHUNK_THRESHOLD) {
      const { transactions, accountInfo } = await parsePDFSingle(base64Data, undefined, model)
      return { success: true, transactions: await toMYR(transactions), source: 'pdf', accountInfo }
    }

    // Chunked parse: split into PDF_CHUNK_SIZE-page sub-documents (zero overlap)
    const { PDFDocument } = await import('pdf-lib')
    const totalChunks = Math.ceil(pageCount / PDF_CHUNK_SIZE)
    const allTransactions: ParsedTransaction[] = []
    let accountInfo: StatementAccountInfo | null = null

    for (let c = 0; c < totalChunks; c++) {
      const start = c * PDF_CHUNK_SIZE
      const pageIndices = Array.from(
        { length: Math.min(PDF_CHUNK_SIZE, pageCount - start) },
        (_, i) => start + i,
      )
      const sub = await PDFDocument.create()
      const pages = await sub.copyPages(srcDoc, pageIndices)
      pages.forEach(p => sub.addPage(p))
      const subBase64 = Buffer.from(await sub.save()).toString('base64')

      const part = await parsePDFSingle(subBase64, { index: c + 1, total: totalChunks }, model)
      allTransactions.push(...part.transactions)
      // account_info comes from the chunk containing the statement header (usually #1)
      if (!accountInfo?.bank_name && part.accountInfo?.bank_name) accountInfo = part.accountInfo
      if (accountInfo) accountInfo.opening_balance ??= part.accountInfo?.opening_balance ?? null
      // closing balance is printed at the END of the statement — prefer later chunks
      if (accountInfo && part.accountInfo?.closing_balance !== null && part.accountInfo?.closing_balance !== undefined) {
        accountInfo.closing_balance = part.accountInfo.closing_balance
      }
    }

    return { success: true, transactions: await toMYR(allTransactions), source: 'pdf', accountInfo }
  } catch (err) {
    console.error('[parsePDFTransaction]', err)
    return { success: false, transactions: [], source: 'pdf', error: String(err) }
  }
}

export async function parseBankStatementImage(
  base64Data: string,
  mimeType: 'image/jpeg' | 'image/png'
): Promise<ParseResult> {
  try {
    const { transactions, accountInfo } = readStatement(await askGemini([
      { text: buildBankStatementPrompt() },
      { inlineData: { mimeType, data: base64Data } },
    ]))
    return { success: true, transactions: await toMYR(transactions), source: 'pdf', accountInfo }
  } catch (err) {
    console.error('[parseBankStatementImage]', err)
    return { success: false, transactions: [], source: 'pdf', error: String(err) }
  }
}

export async function parseInvestmentStatement(base64Data: string): Promise<InvestmentParseResult> {
  try {
    const { trades, statementInfo } = readInvestment(await askGemini([
      { text: buildInvestmentStatementPrompt() },
      { inlineData: { mimeType: 'application/pdf', data: base64Data } },
    ]))
    return { success: true, trades, statementInfo }
  } catch (err) {
    console.error('[parseInvestmentStatement]', err)
    return { success: false, trades: [], statementInfo: null, error: String(err) }
  }
}
