'use client'

import { useState, useRef } from 'react'
import { Button } from '@/components/ui/button'
import type { ParsedTransaction } from '@/lib/ai/parser'
import type { IngestMeta } from '@/lib/types/ingest.types'
import { useLang } from '@/lib/i18n/LanguageProvider'
import { DATE_LOCALE } from '@/lib/i18n'
import BatchImport from './BatchImport'
import { Icon, IconTile, ic } from '@/components/ui/icon'
import { ingestFile, MAX_UPLOAD } from '@/lib/utils/upload'
import { template } from '@/lib/utils/sheet-template'
import { createClient } from '@/lib/supabase/client'
import { useCustomCategories } from '@/lib/hooks/useCustomCategories'
import { todayMY } from '@/lib/utils/date'

export interface DetectedAccount {
  id: string
  name: string
  institution: string
  last4: string
  closing_balance: number | null
  statement_date?: string | null
  was_created: boolean
  /** same bank, but the account on file ends in these digits: perhaps this is a second account there */
  other_number?: string
}

interface Props {
  onParsed: (transactions: ParsedTransaction[], detectedAccount?: DetectedAccount | null, meta?: IngestMeta | null) => void
  onSaved: () => void   // several files are saved here, without the review screen
}

const VALID_TYPES = ['application/pdf', 'image/jpeg', 'image/jpg', 'image/png']
/** by its name: a phone and Excel for Windows do not agree on the type of a .csv */
const isSheet = (f: File) => /\.(xlsx|csv)$/i.test(f.name)
const IMAGE_TYPES = ['image/jpeg', 'image/jpg', 'image/png']

export default function PDFParser({ onParsed, onSaved }: Props) {
  const { t, lang, L } = useLang()
  const [file, setFile] = useState<File | null>(null)
  const [batch, setBatch] = useState<File[] | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [dupBatch, setDupBatch] = useState<{ id: string; created_at: string; inserted_rows: number } | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const cameraInputRef = useRef<HTMLInputElement>(null)
  const custom = useCustomCategories()

  function handleFileSelect(f: File) {
    if (!VALID_TYPES.includes(f.type) && !isSheet(f)) {
      setError(t.parser_pdf_err_type)
      return
    }
    if (f.type === 'application/pdf' && f.size > MAX_UPLOAD) {   // photos are made smaller by themselves
      setError(t.parser_pdf_err_size)
      return
    }
    setError(null)
    setFile(f)
    if (IMAGE_TYPES.includes(f.type)) {
      setPreview(URL.createObjectURL(f))
    } else {
      setPreview(null)
    }
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const picked = [...(e.target.files ?? [])]
    if (picked.length > 1 && picked.some(isSheet)) { setError(L('Excel 模板请一份一份上传')); return }
    if (picked.length > 1) { setBatch(picked.filter(f => VALID_TYPES.includes(f.type))); return }
    if (picked[0]) handleFileSelect(picked[0])
  }

  function clearFile() {
    if (preview) URL.revokeObjectURL(preview)
    setFile(null)
    setPreview(null)
    setError(null)
    setDupBatch(null)
    if (fileInputRef.current) fileInputRef.current.value = ''
    if (cameraInputRef.current) cameraInputRef.current.value = ''
  }

  // Delete the previously imported batch (transactions + batch row, balances auto-reverse).
  // After deletion the file gate no longer matches, so a plain re-parse proceeds.
  async function deleteOldBatch(thenReparse: boolean) {
    if (!dupBatch) return
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/ingest/batch/${dupBatch.id}`, { method: 'DELETE' })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? L('删除旧批次失败'))
      setDupBatch(null)
      if (thenReparse) await handleParse()
      else setError(L('旧批次已删除（{transactions} 笔交易已移除），可重新提取。', { transactions: String(data.deletedTransactions) }))
    } catch (err) {
      setError(err instanceof Error ? err.message : t.err_unknown)
    } finally {
      setLoading(false)
    }
  }

  /** The Excel file to fill in, with my own accounts and categories to choose from */
  async function getTemplate() {
    const { data } = await createClient().from('accounts').select('name').eq('is_active', true).order('created_at')
    const url = URL.createObjectURL(template({ L, lang, accounts: (data ?? []).map(a => a.name), custom, today: todayMY() }))
    Object.assign(document.createElement('a'), { href: url, download: 'Vinus-Finance.xlsx' }).click()
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  }

  async function handleParse() {
    if (!file) return
    setLoading(true)
    setError(null)
    setDupBatch(null)
    try {
      const { status, data } = await ingestFile(isSheet(file) ? 'sheet' : 'pdf', file, L)
      if (status === 409 && data.error === 'duplicate_file') {
        setDupBatch(data.duplicateBatch ?? null)
        throw new Error(L('这份对账单已经导入过了（文件内容相同）。'))
      }
      if (!data.success) throw new Error(data.error ?? t.err_parse_failed)
      const acct: DetectedAccount | null = data.detectedAccount ?? null
      onParsed(data.transactions, acct, {
        batchId: data.batchId ?? null,
        duplicates: data.duplicates ?? [],
        suspected: data.suspected ?? [],
        candidateAccount: data.candidateAccount ?? null,
        suggestedLedger: data.suggestedLedger ?? null,
        reconcile: data.reconcile ?? null,
        noAi: data.noAi,
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : t.err_unknown)
    } finally {
      setLoading(false)
    }
  }

  if (batch) return <BatchImport files={batch} onCancel={() => setBatch(null)} onSaved={onSaved} />

  return (
    <div className="space-y-3">
      {/* Hidden: file picker (PDF + gallery images) */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,application/pdf,image/jpeg,image/jpg,image/png,.xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
        multiple
        className="hidden"
        onChange={handleFileChange}
      />
      {/* Hidden: camera capture */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/jpeg,image/png"
        capture="environment"
        className="hidden"
        onChange={handleFileChange}
      />

      {file ? (
        /* ── File selected ── */
        <div>
          {preview ? (
            <div className="relative rounded-xl overflow-hidden bg-muted mb-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={preview}
                alt="Statement"
                className="w-full max-h-52 object-contain"
              />
              <button
                onClick={clearFile}
                className="absolute top-2 right-2 bg-black/60 text-white rounded-full w-7 h-7 flex items-center justify-center text-xs font-bold"
                aria-label={t.preview_discard}
              >
                ✕
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-3 p-3 rounded-xl bg-muted mb-2">
              <IconTile e="📄" />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium truncate">{file.name}</p>
                <p className="text-xs text-muted-foreground">
                  {(file.size / 1024 / 1024).toFixed(1)} MB
                </p>
              </div>
              <button
                onClick={clearFile}
                className="text-muted-foreground text-sm shrink-0 p-1"
                aria-label={t.preview_discard}
              >
                ✕
              </button>
            </div>
          )}
        </div>
      ) : (
        /* ── No file: show upload options ── */
        <div className="grid grid-cols-2 gap-2">
          <button
            onClick={() => fileInputRef.current?.click()}
            className="h-28 rounded-xl border-2 border-dashed border-border flex flex-col items-center justify-center gap-1.5 text-muted-foreground active:bg-muted transition-colors"
          >
            <IconTile e="📂" />
            <span className="text-xs font-medium text-center leading-tight">{t.parser_pdf_select}</span>
            <span className="text-[11px]">{L('可一次选多份')}</span>
          </button>
          <button
            onClick={() => cameraInputRef.current?.click()}
            className="h-28 rounded-xl border-2 border-dashed border-border flex flex-col items-center justify-center gap-1.5 text-muted-foreground active:bg-muted transition-colors"
          >
            <IconTile e="📷" />
            <span className="text-xs font-medium">{t.parser_pdf_camera}</span>
          </button>
        </div>
      )}

      <p className="text-xs text-muted-foreground text-center">
        {file ? t.parser_pdf_hint : t.parser_pdf_max}
      </p>

      {!file && (
        <button onClick={getTemplate} className="flex w-full items-center gap-3 rounded-xl bg-muted p-3 text-left active:bg-muted/70">
          <IconTile e="⬇️" />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium">{L('下载 Excel 模板')}</span>
            <span className="block text-xs text-muted-foreground">{L('填好再从上面传回来，不用 AI')}</span>
          </span>
        </button>
      )}

      {error && <p className="text-xs text-red-600">{error}</p>}

      {/* Duplicate statement: offer replace / delete-old */}
      {dupBatch && (
        <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 space-y-2">
          <p className="text-xs text-amber-700 dark:text-amber-400">
            {L('旧批次导入于 {date}，共 {inserted_rows} 笔交易。', { date: new Date(dupBatch.created_at).toLocaleDateString(DATE_LOCALE[lang]), inserted_rows: dupBatch.inserted_rows })}
          </p>
          <div className="grid grid-cols-2 gap-2">
            <Button
              variant="outline"
              className="h-9 text-xs"
              onClick={() => deleteOldBatch(false)}
              disabled={loading}
            >
              <Icon e="🗑️" />{' '}{L('仅删除旧批次')}
            </Button>
            <Button
              className="h-9 text-xs bg-amber-700 text-white hover:bg-amber-800"
              onClick={() => deleteOldBatch(true)}
              disabled={loading}
            >
              <Icon e="🔄" />{' '}{L('替换（删除并重新导入）')}
            </Button>
          </div>
        </div>
      )}

      {file && (
        <Button
          className="w-full bg-emerald-700 text-white hover:bg-emerald-800 h-11"
          onClick={handleParse}
          disabled={loading}
        >
          {ic(loading ? t.parser_extracting : t.parser_extract)}
        </Button>
      )}
    </div>
  )
}
