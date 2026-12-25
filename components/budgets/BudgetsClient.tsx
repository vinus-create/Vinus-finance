'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { createClient } from '@/lib/supabase/client'
import { Card, CardContent } from '@/components/ui/card'
import BudgetRow from './BudgetRow'
import SetBudgetSheet from './SetBudgetSheet'
import EmptyState from '@/components/ui/EmptyState'
import { EXPENSE_CATEGORY_MAP } from '@/lib/constants/categories'
import { useLang } from '@/lib/i18n/LanguageProvider'
import type { ExpenseCategory } from '@/lib/types/app.types'
import { useCustomCategories } from '@/lib/hooks/useCustomCategories'
import { getExpenseCategoryLabel } from '@/lib/utils/category-i18n'
import { useFabAction } from '@/lib/hooks/useFabAction'

interface BudgetItem {
  id: string
  category: ExpenseCategory
  budgetAmount: number
  spentAmount: number
}

interface Props {
  year: number
  month: number
  budgetList: BudgetItem[]
}

export default function BudgetsClient({ year, month, budgetList: budgets }: Props) {
  const router = useRouter()
  const { t, lang, L } = useLang()
  const customCats = useCustomCategories('expense')
  const [addOpen, setAddOpen] = useState(false)
  const [editItem, setEditItem] = useState<BudgetItem | null>(null)
  useFabAction(() => { setEditItem(null); setAddOpen(true) })

  async function handleDelete(item: BudgetItem) {
    if (!confirm(L('删除「{x}」预算？', { x: customCats.find(c => c.slug === item.category)?.label ?? getExpenseCategoryLabel(item.category, lang) }))) return
    try {
      const supabase = createClient()
      const { error } = await supabase.from('budgets').delete().eq('id', item.id)
      if (error) throw error
      toast.success(L('预算已删除'))
      router.refresh()
    } catch {
      toast.error(L('删除失败'))
    }
  }

  function handleEdit(item: BudgetItem) {
    setEditItem(item)
    setAddOpen(true)
  }

  function handleSheetClose(open: boolean) {
    setAddOpen(open)
    if (!open) {
      setEditItem(null)
      router.refresh()
    }
  }

  return (
    <>
      <div className="px-4 mt-4 space-y-1 pb-24">
        <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-3">
          {t.budgets_this_month}
        </p>

        {budgets.length === 0 ? (
          <EmptyState emoji="📊" title={t.empty_budgets} body={t.empty_budgets_hint} />
        ) : (
          <Card className="border-0 shadow-sm">
            <CardContent className="p-4">
              {budgets.map(b => {
                const own = customCats.find(c => c.slug === b.category)
                return (
                  <BudgetRow
                    key={b.category}
                    icon={EXPENSE_CATEGORY_MAP[b.category]?.icon ?? own?.icon ?? '🏷️'}
                    label={own?.label ?? getExpenseCategoryLabel(b.category, lang)}
                    budgetAmount={b.budgetAmount}
                    spentAmount={b.spentAmount}
                    onEdit={() => handleEdit(b)}
                    onDelete={() => handleDelete(b)}
                  />
                )
              })}
            </CardContent>
          </Card>
        )}
      </div>

      <SetBudgetSheet
        key={editItem?.id ?? 'new'}
        open={addOpen}
        onOpenChange={handleSheetClose}
        year={year}
        month={month}
        initialCategory={editItem?.category}
        initialAmount={editItem?.budgetAmount}
      />
    </>
  )
}
