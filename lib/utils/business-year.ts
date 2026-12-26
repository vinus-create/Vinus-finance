import type { SupabaseClient } from '@supabase/supabase-js'
import { getShopMonths } from '@/lib/admin/config'
import { selectAll } from '@/lib/utils/select-all'
import { profitAndLoss, type PnlRow } from '@/lib/utils/pnl'
import { shopParts, type BankRow } from '@/lib/utils/shops'
import { loadBooks } from '@/lib/supabase/books'
import { whereItWent, type BookRow } from '@/lib/utils/books'

/** The business book of one year, month by month: bank rows plus what HQ sent about the shops. For the P&L page and the tax pack. */
export async function businessYear(supabase: SupabaseClient, userId: string, year: number) {
  const [rows, sent, moved, { isBusiness }] = await Promise.all([
    selectAll<PnlRow>((from, to) => supabase
      .from('transactions')
      .select('id, type, amount, currency, expense_category, income_category, description, merchant_name, transaction_date')
      .eq('user_id', userId).eq('ledger', 'business')
      .gte('transaction_date', `${year}-01-01`).lte('transaction_date', `${year}-12-31`)
      .order('transaction_date').order('id')
      .range(from, to)),
    getShopMonths(userId),
    selectAll<BookRow & { transaction_date: string }>((from, to) => supabase
      .from('transactions').select('type, amount, currency, account_name, to_account_name, transaction_date')
      .eq('user_id', userId).eq('type', 'transfer')
      .gte('transaction_date', `${year}-01-01`).lte('transaction_date', `${year}-12-31`)
      .order('id').range(from, to)),
    loadBooks(supabase, userId),
  ])
  // from last December on: what a platform sent on 31 December is on the January statement
  const shopMonths = Object.fromEntries(Object.entries(sent).filter(([m]) => m >= `${year - 1}-12` && m <= `${year}-12`))
  const bank = Object.keys(shopMonths).length === 0 ? [] : await selectAll<BankRow>((from, to) => supabase
    .from('transactions')
    .select('id, amount, transaction_date')
    .eq('user_id', userId).eq('currency', 'MYR').in('type', ['income', 'transfer'])
    .gte('transaction_date', `${year - 1}-11-30`).lte('transaction_date', `${year + 1}-01-08`)
    .order('transaction_date').order('id')
    .range(from, to))
  const parts = shopParts(shopMonths, bank)
  const keys = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`)
  return {
    months: keys.map(k => profitAndLoss(rows.filter(r => r.transaction_date.startsWith(k)), parts[k])),
    shops: keys.map(k => parts[k] ? { ...parts[k].month, found: parts[k].found, lost: parts[k].lost, waiting: parts[k].waiting } : null),
    /** what I took out of the shop for myself, less what I put back */
    taken: keys.map(k => whereItWent(moved.filter(r => r.transaction_date.startsWith(k)), isBusiness).toMe),
    last: rows.at(-1)?.transaction_date ?? null,
  }
}
