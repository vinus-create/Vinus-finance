'use client'

import { useEffect } from 'react'
import { useLang } from '@/lib/i18n/LanguageProvider'
import { IconTile } from '@/components/ui/icon'

/** Shown instead of a white page when something breaks. The server side of it has already told the owner (instrumentation.ts). */
export default function ErrorScreen({ error, retry }: { error: unknown; retry: () => void }) {
  const { L } = useLang()
  useEffect(() => { console.error(error) }, [error])
  return (
    <div className="min-h-[70dvh] flex flex-col items-center justify-center gap-4 px-6 text-center">
      <IconTile e="🛠️" className="size-16 rounded-2xl text-3xl" />
      <h1 className="text-lg font-semibold">{L('这一页打不开')}</h1>
      <p className="text-sm text-muted-foreground max-w-xs">{L('你的资料没有丢。请再试一次；如果还是不行，过几分钟再来。')}</p>
      <button onClick={() => retry()} className="h-12 px-8 rounded-xl bg-emerald-700 text-white font-semibold">{L('再试一次')}</button>
    </div>
  )
}
