'use client'

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { EXPENSE_CATEGORY_MAP, INCOME_CATEGORY_MAP } from '@/lib/constants/categories'
import { getCategoryLabel } from '@/lib/utils/category-i18n'
import { useCustomCategories } from '@/lib/hooks/useCustomCategories'
import { useBatchEdit } from '@/lib/contexts/BatchEditContext'
import { cn } from '@/lib/utils'
import DeleteTransactionButton from './DeleteTransactionButton'
import EditTransactionSheet from './EditTransactionSheet'
import type { ExpenseCategory, IncomeCategory, TransactionType, LedgerType } from '@/lib/types/app.types'
import type { LangCode } from '@/lib/i18n'
import { useLang } from '@/lib/i18n/LanguageProvider'
import { shortNames, type Book } from '@/lib/utils/books'
import { Icon, IconTile, ic } from '@/components/ui/icon'

interface Txn {
  id: string
  type: TransactionType
  amount: number
  currency: string
  description: string | null
  merchant_name: string | null
  expense_category: string | null
  income_category: string | null
  transaction_date: string
  transaction_time: string | null
  account_name: string
  to_account_name?: string | null
  ledger?: LedgerType
  /** a transfer that changes books, seen from the book on the screen */
  way?: 'in' | 'out'
}

interface Props {
  txn: Txn
  lang: LangCode
  showDate?: boolean // account detail page groups by month, so rows must carry their date
  /** Render from this account's point of view: a transfer INTO it shows as +. */
  viewAccount?: string
  book?: Book
}

export default function TransactionRow({ txn, lang, showDate, viewAccount, book = 'all' }: Props) {
  const router = useRouter()
  const { L } = useLang()
  const [editing, setEditing] = useState(false)
  const [localTxn, setLocalTxn] = useState(txn)

  // Keep localTxn in sync with prop (after router.refresh() updates server data)
  useEffect(() => {
    if (!editing) setLocalTxn(txn)
  }, [txn, editing])

  const customCats = useCustomCategories()
  const batch = useBatchEdit()

  const catValue = localTxn.type === 'expense' ? localTxn.expense_category : localTxn.income_category
  const cat = localTxn.type === 'expense' && localTxn.expense_category
    ? EXPENSE_CATEGORY_MAP[localTxn.expense_category as ExpenseCategory]
    : localTxn.income_category
    ? INCOME_CATEGORY_MAP[localTxn.income_category as IncomeCategory]
    : undefined
  const customMeta = !cat && catValue ? customCats.find(c => c.slug === catValue) : undefined
  // My own money moving: neither earned nor spent. It gets a sign only where one side is being looked at.
  const isTransfer = localTxn.type === 'transfer'
  const icon = cat?.icon ?? customMeta?.icon ?? (localTxn.type === 'income' ? '💰' : isTransfer ? '🔄' : '💸')
  const way = !isTransfer ? undefined : viewAccount
    ? (localTxn.to_account_name === viewAccount && localTxn.account_name !== viewAccount ? 'in' : 'out')
    : txn.way
  const positive = localTxn.type === 'income' || way === 'in'
  const sign = positive ? '+' : localTxn.type === 'expense' || way === 'out' ? '−' : ''
  const cur = localTxn.currency && localTxn.currency !== 'MYR' ? localTxn.currency : 'RM'
  const crosses = !txn.way || book === 'all' ? null
    : book === 'business' ? (txn.way === 'out' ? L('拿给自己') : L('你放回'))
    : txn.way === 'in' ? L('从生意') : L('放回生意')
  const [from, to] = shortNames(localTxn.account_name, localTxn.to_account_name)
  const label = isTransfer ? crosses ?? (from && to ? L('自己的钱搬家，不算花费') : localTxn.description || localTxn.merchant_name || L('自己的钱搬家'))      // an end is missing: the words say more, "lent to Ah Meng"
    : catValue ? (cat ? getCategoryLabel(catValue, localTxn.type, lang) : (customMeta?.label ?? catValue)) : ''
  const name = isTransfer ? `${from || L('另一个户口')} → ${to || L('另一个户口')}` : localTxn.merchant_name ?? localTxn.description ?? label ?? 'Unnamed'

  const isSelected = batch.active && batch.selected.has(localTxn.id)

  return (
    <>
      <div
        className={cn(
          'flex items-center gap-3 p-3 rounded-xl border transition-colors cursor-pointer',
          isSelected ? 'bg-emerald-50 border-emerald-400 dark:bg-emerald-950/30' : 'bg-card border-border active:bg-muted'
        )}
        onClick={() => batch.active ? batch.toggle(localTxn.id) : setEditing(true)}
      >
        {batch.active && (
          <span className={cn(
            'w-5 h-5 rounded-md border-2 flex items-center justify-center shrink-0 text-[11px] font-bold',
            isSelected ? 'bg-emerald-700 border-emerald-700 text-white' : 'border-muted-foreground/40'
          )}>
            {isSelected && '✓'}
          </span>
        )}
        <IconTile e={icon} className="size-9 text-base" />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5">
            <p className={cn('text-sm font-medium', isTransfer ? 'line-clamp-2' : 'truncate')}>{name}</p>
            {localTxn.ledger === 'business' && !isTransfer && book === 'all' && (
              <span className="shrink-0 text-[11px] bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400 px-1.5 py-0.5 rounded-full font-semibold">
                <Icon e="🏪" />
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {label && name !== label && (
              <p className="text-xs text-muted-foreground truncate">{ic(label)}</p>
            )}
            {(showDate || localTxn.transaction_time) && (
              <p className="text-xs text-muted-foreground shrink-0">
                {showDate && `${localTxn.transaction_date.slice(5).replace('-', '/')} `}
                {localTxn.transaction_time?.slice(0, 5)}
              </p>
            )}
          </div>
        </div>
        <p className={cn(
          'text-sm font-semibold shrink-0',
          positive ? 'text-emerald-700' : sign ? 'text-foreground' : 'text-muted-foreground'
        )}>
          {sign}{cur} {Number(localTxn.amount).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
        </p>
        {!batch.active && (
          <div onClick={e => e.stopPropagation()}>
            <DeleteTransactionButton id={localTxn.id} />
          </div>
        )}
      </div>

      <EditTransactionSheet
        txn={localTxn}
        open={editing}
        onClose={() => setEditing(false)}
        onSaved={() => {
          setEditing(false)
          router.refresh()
        }}
      />
    </>
  )
}
