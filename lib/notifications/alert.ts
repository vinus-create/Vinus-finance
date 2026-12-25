import { createAdminClient } from '@/lib/supabase/admin'
import { getAppConfig } from '@/lib/admin/config'
import { tg } from './telegram'
import { msgLang } from './daily'

// Something broke and nobody is looking at the log: tell the owner on Telegram.
// Who that is stands in app_config.alert_user_id, a user of this app with Telegram linked.
const HEAD = { zh: '🛠 Vinus Finance 出了问题', en: '🛠 Vinus Finance has a problem', ms: '🛠 Vinus Finance ada masalah' }
const AGAIN_AFTER = 3600_000
const sent = new Map<string, number>()   // ponytail: per server instance, so a second instance may say it once more

/** Logs and tells. Never throws: it is called from places that are already handling an error. */
export async function alertOwner(where: string, problem: unknown): Promise<void> {
  console.error(`[${where}]`, problem)
  try {
    const what = (problem instanceof Error ? problem.message : String(problem)).slice(0, 300)
    const key = `${where}|${what.slice(0, 60)}`
    if (Date.now() - (sent.get(key) ?? 0) < AGAIN_AFTER) return
    sent.set(key, Date.now())
    const owner = await getAppConfig('alert_user_id')
    if (!owner) return
    const { data } = await createAdminClient().from('profiles').select('telegram_id, locale').eq('id', owner).maybeSingle()
    if (data?.telegram_id) await tg('sendMessage', { chat_id: data.telegram_id, text: `${HEAD[msgLang(data.locale)]}\n${where}: ${what}` })
  } catch (e) {
    console.error('[alert]', e)
  }
}
