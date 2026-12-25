'use client'

import { useState } from 'react'
import { Download, Share2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { ic } from '@/components/ui/icon'
import { createClient } from '@/lib/supabase/client'
import { useLang } from '@/lib/i18n/LanguageProvider'
import { RECEIPTS } from '@/lib/utils/receipt'
import type { TaxPack as Pack } from '@/lib/utils/tax-pack'
import { zip } from '@/lib/utils/zip'

const AT_ONCE = 6   // photos fetched side by side

/** Everything of one year in one .zip, for the tax agent or for the drawer. */
export default function TaxPack({ year }: { year: number }) {
  const { L } = useLang()
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<{ file: File; photos: number; lost: number; missing: number } | null>(null)

  async function build() {
    setBusy(true)
    try {
      const res = await fetch(`/api/tax-pack?year=${year}`)
      if (!res.ok) throw new Error(String(res.status))
      const pack: Pack = await res.json()
      const text = new TextEncoder(), storage = createClient().storage.from(RECEIPTS)
      const files = pack.files.map(f => ({ name: f.name, data: text.encode(f.text) }))
      let lost = 0
      for (let i = 0; i < pack.photos.length; i += AT_ONCE) {
        const got = await Promise.all(pack.photos.slice(i, i + AT_ONCE).map(async p => {
          const { data } = await storage.download(p.path)
          return data ? { name: p.name, data: new Uint8Array(await data.arrayBuffer()) } : null
        }))
        for (const f of got) if (f) files.push(f); else lost++
      }
      setDone({ file: new File([zip(files)], `vinus-tax-${year}.zip`, { type: 'application/zip' }), photos: pack.photos.length - lost, lost, missing: pack.missing })
    } catch {
      toast.error(L('打包失败，请再试一次'))
    } finally {
      setBusy(false)
    }
  }

  function download() {
    if (!done) return
    const url = URL.createObjectURL(done.file)
    Object.assign(document.createElement('a'), { href: url, download: done.file.name }).click()
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  }
  // a phone can hand it straight to WhatsApp or e-mail; not every browser lets a .zip through
  const canShare = !!done && typeof navigator.canShare === 'function' && navigator.canShare({ files: [done.file] })

  return (
    <section className="rounded-2xl border border-border bg-card p-4">
      <h2 className="text-sm font-semibold">{ic(L('🗂️ {year} 报税包', { year }))}</h2>
      {!done ? <>
        <p className="mt-1 text-xs text-muted-foreground">{L('减免清单、单据照片、生意损益和全部交易，打成一个文件给会计。')}</p>
        <Button onClick={build} disabled={busy} className="mt-3 h-11 w-full bg-emerald-700 text-white hover:bg-emerald-800">{busy ? L('打包中…') : L('一键打包')}</Button>
      </> : <>
        <p className="mt-1 text-xs text-muted-foreground">{L('好了：{size} MB，里面有 {n} 张单据照片。', { size: Math.max(0.1, done.file.size / 1e6).toFixed(1), n: done.photos })}</p>
        {done.lost > 0 && <p className="mt-1 text-xs font-medium text-red-600">{L('有 {n} 张照片拿不到，请再打包一次。', { n: done.lost })}</p>}
        {done.missing > 0 && <a href={`/receipts?y=${year}`} className="mt-1 block text-xs font-medium text-amber-800">{L('{n} 笔报税的支出还没有单据', { n: done.missing })} →</a>}
        <div className="mt-3 flex gap-2">
          <Button onClick={download} className="h-11 flex-1 bg-emerald-700 text-white hover:bg-emerald-800"><Download className="size-4" />{L('下载')}</Button>
          {canShare && <Button variant="outline" onClick={() => void navigator.share({ files: [done.file] }).catch(() => {})} className="h-11 flex-1"><Share2 className="size-4" />{L('发给会计')}</Button>}
        </div>
      </>}
    </section>
  )
}
