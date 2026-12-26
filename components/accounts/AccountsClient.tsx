'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import type { NetWorth } from '@/lib/utils/money'
import type { Account, Whose } from '@/lib/types/app.types'
import { useLang } from '@/lib/i18n/LanguageProvider'
import { ACCOUNT_TYPE_CONFIG } from '@/lib/constants/accounts'
import AccountCard from './AccountCard'
import AddAccountSheet from './AddAccountSheet'
import EmptyState from '@/components/ui/EmptyState'
import { useFabAction } from '@/lib/hooks/useFabAction'
import { Icon, IconTile, ic } from '@/components/ui/icon'

interface Props {
  accounts: Account[]
  worth: NetWorth
  /** both books on the screen: how much is in each */
  split: { personal: number; business: number } | null
  whose: Record<string, Whose>
}

const rm = (n: number) => `RM ${n.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const TYPE_ORDER = ['bank', 'ewallet', 'investment', 'cash', 'credit_card', 'other'] as const

export default function AccountsClient({ accounts, worth, split, whose }: Props) {
  const { t, L } = useLang()
  const [addOpen, setAddOpen] = useState(false)
  const [editAccount, setEditAccount] = useState<Account | undefined>()
  useFabAction(() => setAddOpen(true))

  const have = worth.have + worth.things
  const owe = worth.owe + (worth.complete ? worth.loans : 0)

  // Group by type
  const grouped = TYPE_ORDER.reduce((acc, type) => {
    const items = accounts.filter(a => a.account_type === type)
    if (items.length > 0) acc[type] = items
    return acc
  }, {} as Record<string, Account[]>)

  const typeLabel: Record<string, string> = {
    bank:        t.account_type_bank,
    ewallet:     t.account_type_ewallet,
    investment:  t.account_type_investment,
    cash:        t.account_type_cash,
    credit_card: t.account_type_credit,
    other:       t.account_type_other,
  }

  return (
    <div className="pb-28">
      {/* ── Net Worth Summary ── */}
      <div className="mx-4 mt-4 p-4 rounded-2xl bg-card border border-border">
        <p className="text-xs text-muted-foreground mb-1">{t.accounts_net_worth}</p>
        <p className={`text-3xl font-bold tabular-nums mb-4 ${worth.total >= 0 ? 'text-foreground' : 'text-red-700'}`}>
          {worth.total < 0 && '−'}{rm(Math.abs(worth.total))}
        </p>
        <div className="grid grid-cols-2 gap-3">
          <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30">
            <p className="text-xs text-muted-foreground">{t.accounts_total_assets}</p>
            <p className="text-sm font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">{rm(have)}</p>
          </div>
          <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30">
            <p className="text-xs text-muted-foreground">{t.accounts_total_liabilities}</p>
            <p className="text-sm font-bold text-red-700 dark:text-red-400 tabular-nums">{rm(owe)}</p>
          </div>
        </div>
        {have + owe > 0 && (
          <div className="mt-3 h-2 bg-red-200 dark:bg-red-900/30 rounded-full overflow-hidden">
            <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${(have / (have + owe)) * 100}%` }} />
          </div>
        )}
        {split && (
          <div className="mt-3 grid grid-cols-2 gap-3 text-sm tabular-nums">
            {([['👤', L('个人户口'), split.personal], ['🏪', L('生意户口'), split.business]] as const).map(([e, label, n]) => (
              <p key={label}><span className="block text-xs text-muted-foreground"><Icon e={e} /> {label}</span><b className={n < 0 ? 'text-red-700' : ''}>{n < 0 && '−'}{rm(Math.abs(n))}</b></p>
            ))}
          </div>
        )}
        {!worth.complete && (
          <Link href="/assets" className="mt-3 flex items-center gap-3 p-3 min-h-11 rounded-xl bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-300 text-xs">
            <IconTile e="🏠" className="size-9 text-base" />
            <span className="flex-1">{L('贷款 {loans} 还没算进来。填上房子和车现在值多少，净资产才完整', { loans: rm(worth.loans) })}</span>
            <ChevronRight className="size-4 shrink-0" />
          </Link>
        )}
      </div>

      {/* ── Account Groups ── */}
      {accounts.length === 0 ? (
        <div className="px-4 mt-6">
          <EmptyState
            emoji="🏦"
            title={t.empty_accounts}
            body={t.empty_accounts_hint}
          />
        </div>
      ) : (
        <div className="px-4 mt-5 space-y-5">
          {TYPE_ORDER.map(type => {
            const items = grouped[type]
            if (!items) return null
            const cfg = ACCOUNT_TYPE_CONFIG[type]
            const subtotal = items.reduce((s, a) => s + Number(a.balance), 0)
            return (
              <div key={type}>
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2">
                    <span>{ic(cfg.emoji)}</span>
                    <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                      {typeLabel[type]}
                    </span>
                  </div>
                  <span className={`text-xs font-semibold ${subtotal < 0 ? 'text-red-700' : 'text-muted-foreground'}`}>
                    RM {subtotal.toLocaleString('en-MY', { minimumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="space-y-2">
                  {items.map(account => (
                    <AccountCard
                      key={account.id}
                      account={account}
                      whose={whose[account.name]}
                      onEdit={() => { setEditAccount(account); setAddOpen(true) }}
                    />
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      )}

      <AddAccountSheet
        open={addOpen}
        onOpenChange={(o) => { setAddOpen(o); if (!o) setEditAccount(undefined) }}
        account={editAccount}
        whose={editAccount ? whose[editAccount.name] : 'personal'}
        column={accounts.some(a => 'ledger' in a)}
      />
    </div>
  )
}
