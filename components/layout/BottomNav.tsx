'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useState, useEffect } from 'react'
import { Home, ArrowLeftRight, Plus, Wallet, LayoutGrid } from 'lucide-react'
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { cn } from '@/lib/utils'
import { useLang } from '@/lib/i18n/LanguageProvider'
import MenuCustomizeSheet from './MenuCustomizeSheet'
import { useFab } from '@/lib/contexts/FabContext'
import { Icon, IconTile, ic } from '@/components/ui/icon'

export default function BottomNav() {
  const pathname = usePathname()
  const router = useRouter()
  const { t, L } = useLang()
  const { fabAction } = useFab()
  const [menuOpen, setMenuOpen] = useState(false)
  const [customizeOpen, setCustomizeOpen] = useState(false)

  const DEFAULT_MORE_ITEMS = [
    { href: '/tidy',           label: L('一分钟整理'),           emoji: '🧹' },
    { href: '/business',       label: L('生意损益'),             emoji: '🏪' },
    { href: '/receipts',       label: L('单据夹'),               emoji: '🗂️' },
    { href: '/bills',          label: t.more_bills,          emoji: '🧾' },
    { href: '/budgets',        label: t.more_budgets,        emoji: '📊' },
    { href: '/loans',          label: t.more_loans,          emoji: '🏦' },
    { href: '/stocks',         label: t.more_stocks,         emoji: '📈' },
    { href: '/payslip',        label: L('月薪管理'),             emoji: '💼' },
    { href: '/savings-goals',  label: t.more_savings_goals,  emoji: '🎯' },
    { href: '/receivables',    label: t.more_receivables,    emoji: '🤝' },
    { href: '/assets',         label: t.more_assets,         emoji: '🏠' },
    { href: '/insights',       label: t.more_insights,       emoji: '🤖' },
    { href: '/tax',            label: t.more_tax,            emoji: '🏛️' },
    { href: '/reminders',      label: t.more_reminders,      emoji: '🔔' },
    { href: '/settings',       label: t.more_settings,       emoji: '⚙️' },
  ]

  const [moreItems, setMoreItems] = useState(DEFAULT_MORE_ITEMS)

  // Load saved order from localStorage
  useEffect(() => {
    try {
      const saved = localStorage.getItem('menu_order')
      if (!saved) return
      const hrefs: string[] = JSON.parse(saved)
      const reordered = hrefs
        .map(href => DEFAULT_MORE_ITEMS.find(m => m.href === href))
        .filter(Boolean) as typeof DEFAULT_MORE_ITEMS
      // Append any new items not in saved order
      const missing = DEFAULT_MORE_ITEMS.filter(m => !hrefs.includes(m.href))
      setMoreItems([...reordered, ...missing])
    } catch { /* ignore */ }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const NAV_ITEMS = [
    { href: '/dashboard', label: t.nav_home, icon: Home },
    { href: '/transactions', label: t.nav_transactions, icon: ArrowLeftRight },
    { href: null, label: t.nav_add, icon: Plus, isFab: true },
    { href: '/accounts', label: t.nav_accounts, icon: Wallet },
    { href: null, label: t.nav_more, icon: LayoutGrid, isMore: true },
  ]

  return (
    <>
      <nav className="bottom-nav fixed bottom-0 left-0 right-0 z-50 bg-background/95 backdrop-blur-md border-t border-border">
        <div className="flex items-center justify-around h-16">
          {NAV_ITEMS.map((item) => {
            if (item.isFab) {
              return (
                <button
                  key="fab"
                  onClick={() => fabAction ? fabAction() : router.push('/transactions?new=1')}
                  className="flex items-center justify-center w-14 h-14 rounded-full bg-emerald-700 shadow-lg shadow-emerald-700/30 active:scale-95 transition-transform -mt-5"
                  aria-label={t.nav_add_aria}
                >
                  <Plus className="w-7 h-7 text-white" strokeWidth={2.5} />
                </button>
              )
            }

            if (item.isMore) {
              return (
                <Sheet key="more" open={menuOpen} onOpenChange={setMenuOpen}>
                  <SheetTrigger
                    className="flex flex-col items-center justify-center gap-1 min-w-[3rem] min-h-[2.75rem] px-2 bg-transparent border-0 cursor-pointer"
                    aria-label={t.nav_more}
                  >
                    <LayoutGrid className={cn('w-6 h-6', 'text-muted-foreground')} strokeWidth={1.5} />
                    <span className="text-[11px] text-muted-foreground">{t.nav_more}</span>
                  </SheetTrigger>
                  <SheetContent side="bottom" className="rounded-t-2xl max-h-[85dvh] overflow-y-auto pb-safe">
                    <SheetHeader className="mb-1 flex flex-row items-center justify-between pr-8">
                      <SheetTitle>{t.nav_more}</SheetTitle>
                      <button
                        onClick={() => { setMenuOpen(false); setCustomizeOpen(true) }}
                        className="text-xs text-muted-foreground hover:text-foreground px-3 py-2 rounded-lg bg-muted transition-colors"
                      >
                        <Icon e="⚙️" />{' '}{L('自定义排序')}
                      </button>
                    </SheetHeader>
                    <div className="grid grid-cols-2 gap-3 px-4"
                         style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 1.25rem)' }}>
                      {moreItems.map((mi) => (
                        <Link
                          key={mi.href}
                          href={mi.href}
                          onClick={() => setMenuOpen(false)}
                          className="flex items-center gap-3 p-3 rounded-xl bg-muted active:bg-muted/70 transition-colors"
                        >
                          <IconTile e={mi.emoji} />
                          <span className="text-sm font-medium">{ic(mi.label)}</span>
                        </Link>
                      ))}
                    </div>
                  </SheetContent>
                </Sheet>
              )
            }

            const isActive = item.href ? pathname === item.href || pathname.startsWith(item.href + '/') : false
            const NavIcon = item.icon

            return (
              <Link
                key={item.href}
                href={item.href!}
                className="flex flex-col items-center justify-center gap-1 min-w-[3rem] min-h-[2.75rem] px-2"
                aria-current={isActive ? 'page' : undefined}
              >
                <NavIcon
                  className={cn('w-6 h-6', isActive ? 'text-emerald-700' : 'text-muted-foreground')}
                  strokeWidth={isActive ? 2 : 1.5}
                />
                <span className={cn('text-[11px]', isActive ? 'text-emerald-700 font-semibold' : 'text-muted-foreground')}>
                  {ic(item.label)}
                </span>
              </Link>
            )
          })}
        </div>
      </nav>

      <MenuCustomizeSheet
        open={customizeOpen}
        onOpenChange={setCustomizeOpen}
        items={moreItems}
        onOrderChange={setMoreItems}
      />
    </>
  )
}
