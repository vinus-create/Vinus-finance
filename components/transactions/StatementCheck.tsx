import type { IngestMeta } from '@/lib/types/ingest.types'
import { Icon } from '@/components/ui/icon'
import { useLang } from '@/lib/i18n/LanguageProvider'

const rm = (n: number) => `RM ${n.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** The bank's own arithmetic as a check on what was read: opening + rows = closing. noAi: the computer did it, for nothing. */
export default function StatementCheck({ check, noAi }: { check: IngestMeta['reconcile']; noAi?: boolean }) {
  const { L } = useLang()
  const free = noAi && <p className="text-xs text-muted-foreground"><Icon e="⚡" />{' '}{L('电脑自己读的，没有用 AI')}</p>
  if (!check) return free || null
  const ok = Math.abs(check.diff) < 0.01
  return (<>
    <div className={`flex items-center gap-2 p-3 rounded-xl text-xs ${ok
      ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-400' : 'bg-amber-50 text-amber-900 dark:bg-amber-950/30 dark:text-amber-400'}`}>
      <Icon e={ok ? '✅' : '⚠️'} className="text-lg shrink-0" />
      <div>
        <p className="font-semibold">{ok ? L('对得上，一分不差') : L('差 {x}，可能漏读或读错一笔', { x: rm(Math.abs(check.diff)) })}</p>
        <p className="opacity-80">{L('期初 {opening} → 期末 {closing}', { opening: rm(check.opening), closing: rm(check.closing) })}</p>
      </div>
    </div>
    {free}
  </>)
}
