import { createAdminClient } from '@/lib/supabase/admin'
import { todayMY } from '@/lib/utils/date'

/** Far above normal use (a year of statements is about 30 reads), low enough that a stranger's account cannot run up the bill. */
export const AI_READS_PER_DAY = 150

/** Counts one read for this user and says whether it is still within the day's limit. */
export async function aiAllowed(userId: string): Promise<boolean> {
  try {
    const db = createAdminClient(), tier = `user:${userId}`
    await db.rpc('increment_api_usage', { p_tier: tier })
    const { data } = await db.from('api_usage').select('count').eq('day', todayMY()).eq('tier', tier).maybeSingle()
    return (data?.count ?? 0) <= AI_READS_PER_DAY
  } catch {
    return true   // the counter being down is no reason to refuse the user
  }
}
