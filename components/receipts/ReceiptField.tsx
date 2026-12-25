'use client'

import { useEffect, useRef, useState } from 'react'
import { Camera } from 'lucide-react'
import { toast } from 'sonner'
import { createClient } from '@/lib/supabase/client'
import { RECEIPTS, shrinkPhoto, storeReceipt } from '@/lib/utils/receipt'
import { useLang } from '@/lib/i18n/LanguageProvider'

/** The receipt of one transaction: shows the photo, or a button to add one. */
export default function ReceiptField({ txnId, onSaved }: { txnId: string; onSaved?: () => void }) {
  const { L } = useLang()
  const [url, setUrl] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [version, setVersion] = useState(0)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let gone = false
    void (async () => {
      const supabase = createClient()
      const { data } = await supabase.from('transactions').select('receipt_url').eq('id', txnId).maybeSingle()
      if (!data?.receipt_url) return
      const { data: signed } = await supabase.storage.from(RECEIPTS).createSignedUrl(data.receipt_url, 3600)
      if (!gone && signed) setUrl(signed.signedUrl)
    })()
    return () => { gone = true }
  }, [txnId, version])

  async function pick(file: File | undefined) {
    if (!file) return
    setBusy(true)
    try {
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) throw new Error(L('未登录'))
      const problem = await storeReceipt(supabase, user.id, txnId, await shrinkPhoto(file))
      if (problem) throw new Error(problem)
      toast.success(L('单据已保存'))
      setVersion(v => v + 1)
      onSaved?.()
    } catch (e) {
      toast.error(e instanceof Error ? L(e.message) : L('单据没有保存'))
    } finally {
      setBusy(false)
      if (input.current) input.current.value = ''
    }
  }

  return (
    <div className="flex items-center gap-3">
      {url && (
        <a href={url} target="_blank" rel="noreferrer" className="shrink-0">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt={L('单据照片')} className="h-16 w-12 rounded-lg border border-border object-cover" />
        </a>
      )}
      <input ref={input} type="file" accept="image/*" className="hidden" onChange={e => void pick(e.target.files?.[0])} />
      <button type="button" onClick={() => input.current?.click()} disabled={busy}
        className="flex h-11 flex-1 items-center justify-center gap-2 rounded-lg border border-dashed border-border text-xs font-medium text-muted-foreground active:bg-muted disabled:opacity-60">
        <Camera className="size-4" /> {busy ? L('保存中…') : url ? L('换一张') : L('加单据照片')}
      </button>
    </div>
  )
}
