import { ACCOUNT_TYPE_CONFIG } from '@/lib/constants/accounts'
import type { AccountType } from '@/lib/types/app.types'
import { Icon } from '@/components/ui/icon'
import { cn } from '@/lib/utils'

// Bank and wallet colours with a short name. Plain letters, not their logos.
// First match wins: "MAE" and "Maybank Trade" before "Maybank".
const BRANDS: Array<[RegExp, string, string, dark?: true]> = [
  [/\bepf\b|kwsp/i, 'EPF', '#123a7a'], [/\bmae\b/i, 'MAE', '#ffc83d', true], [/maybank|\bmbb\b/i, 'MBB', '#ffc83d', true],
  [/cimb/i, 'CIMB', '#a3122a'], [/public\s?bank|\bpbb?\b/i, 'PBB', '#c8102e'], [/\brhb\b/i, 'RHB', '#0067b1'], [/hong\s?leong|\bhlb\b/i, 'HLB', '#0a4a8f'],
  [/ambank|\bamb\b/i, 'AMB', '#d7282f'], [/bank islam|\bbimb\b/i, 'BIMB', '#b3123f'], [/\bbsn\b/i, 'BSN', '#007c89'], [/affin/i, 'AFB', '#1f4e9b'], [/alliance/i, 'ABMB', '#0b4ea2'],
  [/hsbc/i, 'HSBC', '#db0011'], [/\buob\b/i, 'UOB', '#0b3b8c'], [/ocbc/i, 'OCBC', '#d7261e'], [/standard chartered|\bscb?\b/i, 'SC', '#0a6e3c'], [/gx\s?bank/i, 'GX', '#6d28d9'], [/aeon/i, 'AEON', '#a3007c'],
  [/\btng\b|touch.?n.?go/i, 'TNG', '#0a5fd0'], [/grab/i, 'Grab', '#00813a'], [/shopee/i, 'SPay', '#d73211'], [/boost/i, 'Boost', '#c8102e'], [/bigpay/i, 'Big', '#0a6cc4'], [/setel/i, 'Setel', '#0a5ea8'],
  [/asnb|\basb\b/i, 'ASNB', '#8a1538'], [/moomoo/i, 'moo', '#c2410c'], [/stashaway/i, 'SA', '#0f766e'], [/kenanga/i, 'KNG', '#1d4ed8'], [/wise/i, 'Wise', '#9fe870', true], [/luno/i, 'Luno', '#1d4ed8'],
]
const brandOf = (name: string) => BRANDS.find(([re]) => re.test(name))

/** Square in the bank's colour; an unknown name gets the drawn icon of its account type. */
export default function AccountTile({ name, type, className }: { name: string; type: string; className?: string }) {
  const brand = brandOf(name)
  const cfg = ACCOUNT_TYPE_CONFIG[type as AccountType] ?? ACCOUNT_TYPE_CONFIG.other
  return (
    <span aria-hidden className={cn('inline-flex size-10 shrink-0 items-center justify-center rounded-xl text-[11px] font-bold tracking-tight', className)}
      style={brand ? { backgroundColor: brand[2], color: brand[3] ? '#1f2937' : '#fff' } : { backgroundColor: `${cfg.color}1f`, color: cfg.color }}>
      {brand ? brand[1] : <Icon e={cfg.emoji} className="text-lg" />}
    </span>
  )
}

/** The same colour as a dot, for account chips. */
export function AccountDot({ name, type }: { name: string; type: string }) {
  const color = brandOf(name)?.[2] ?? (ACCOUNT_TYPE_CONFIG[type as AccountType] ?? ACCOUNT_TYPE_CONFIG.other).color
  return <span aria-hidden className="inline-block size-2.5 shrink-0 rounded-full ring-1 ring-white/70" style={{ backgroundColor: color }} />
}
