// One place that talks to the Telegram Bot API.
// TELEGRAM_API_BASE is only set by scripts/local-test.mjs, so tests never message anyone.
const TOKEN = process.env.TELEGRAM_BOT_TOKEN
const BASE = process.env.TELEGRAM_API_BASE || 'https://api.telegram.org'

export interface TgButton { text: string; callback_data?: string; url?: string }

/** Call a Bot API method. Failures are logged and returned, never thrown: a bot reply must not undo a saved row. */
export async function tg<T = unknown>(method: string, body: Record<string, unknown>): Promise<{ ok: boolean; result?: T; description?: string }> {
  if (!TOKEN) return { ok: false, description: 'TELEGRAM_BOT_TOKEN is not set' }
  try {
    const res = await fetch(`${BASE}/bot${TOKEN}/${method}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000),
    })
    const data = await res.json() as { ok: boolean; result?: T; description?: string }
    if (!data.ok) console.error(`[TG ${method}]`, data.description)
    return data
  } catch (e) {
    console.error(`[TG ${method}]`, e instanceof Error ? e.message : e)
    return { ok: false, description: 'network error' }
  }
}

export async function tgDownload(fileId: string): Promise<Buffer | null> {
  const f = await tg<{ file_path?: string }>('getFile', { file_id: fileId })
  if (!f.result?.file_path) return null
  const res = await fetch(`${BASE}/file/bot${TOKEN}/${f.result.file_path}`, { signal: AbortSignal.timeout(10_000) }).catch(() => null)
  return res?.ok ? Buffer.from(await res.arrayBuffer()) : null
}

/** Names go into Markdown messages; an unmatched _ or * makes Telegram refuse the whole message. */
export const md = (s: string) => s.replace(/[_*`[\]]/g, ' ').replace(/ {2,}/g, ' ').trim()
