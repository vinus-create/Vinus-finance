import Link from 'next/link'
import { getServerTranslations } from '@/lib/i18n/server'
import { IconTile } from '@/components/ui/icon'

export default async function NotFound() {
  const { L } = await getServerTranslations()
  return (
    <div className="min-h-[100dvh] flex flex-col items-center justify-center gap-4 px-6 text-center">
      <IconTile e="🔍" className="size-16 rounded-2xl text-3xl" />
      <h1 className="text-lg font-semibold">{L('找不到这一页')}</h1>
      <Link href="/dashboard" className="h-12 px-8 rounded-xl bg-emerald-700 text-white font-semibold grid place-content-center">{L('回主页')}</Link>
    </div>
  )
}
