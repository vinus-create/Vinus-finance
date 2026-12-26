import { cookies } from 'next/headers'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Account } from '@/lib/types/app.types'
import { accountBooks, whose, type Book } from '@/lib/utils/books'
import { todayMY } from '@/lib/utils/date'
import { must } from '@/lib/utils/must'
import { selectAll } from '@/lib/utils/select-all'

/** Which book is on the screen, chosen with <BookSwitch>. Without a business there is only one. */
export async function chosenBook(hasBusiness: boolean): Promise<Book> {
  const v = hasBusiness ? (await cookies()).get('book')?.value : null
  return v === 'personal' || v === 'business' ? v : 'all'
}

/** Every account, switched-off ones too, and whose it is. A year of rows is only read while an account does not say it itself. */
export async function loadBooks(supabase: SupabaseClient, userId: string) {
  const accounts = ((await must(supabase.from('accounts').select('*').eq('user_id', userId).order('created_at'))).data ?? []) as Account[]
  const rows = await (accounts.length > 0 && accounts.every(a => whose(a))
    ? must(supabase.from('transactions').select('type, ledger, account_name').eq('user_id', userId).eq('ledger', 'business').limit(1)).then(r => r.data ?? [])
    : selectAll<{ type: string; ledger: string | null; account_name: string }>((from, to) => supabase.from('transactions').select('type, ledger, account_name')
      .eq('user_id', userId).gte('transaction_date', todayMY(-400)).order('id').range(from, to)))
  return { accounts, ...accountBooks(accounts, rows) }
}
