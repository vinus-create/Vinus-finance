// GET /api/cron/keepalive
// Daily no-op query so the free-tier Supabase project never hits the ~7-day
// idle timer and auto-pauses (which takes DNS down and breaks every login).
// Uses the service-role client on purpose: the cookie-based client has no
// session in a cron request, so RLS would block the read and no real query
// would reach Postgres — i.e. it would not count as activity.

import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { telegramWebhookSecret } from '@/lib/utils/webhook-auth'
import { tg } from '@/lib/notifications/telegram'
import { alertOwner } from '@/lib/notifications/alert'

export const runtime = 'nodejs'

/** Re-register our own bot webhook with its secret, so forged updates are refused. */
async function secureTelegramWebhook(): Promise<string> {
  const token = process.env.TELEGRAM_BOT_TOKEN
  if (!token) return 'no bot configured'
  const { result } = await tg<{ url?: string }>('getWebhookInfo', {})
  if (!result?.url?.endsWith('/api/telegram/webhook')) return 'webhook not set to this app'
  const set = await tg('setWebhook', { url: result.url, secret_token: telegramWebhookSecret(token) })
  return set.ok ? 'secured' : 'failed'
}

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET
  const auth = req.headers.get('authorization')
  if (!secret || auth !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const supabase = createAdminClient()
    const { error } = await supabase
      .from('transactions')
      .select('id', { count: 'exact', head: true })
      .limit(1)
    if (error) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 })
    }
    // Net-worth history (migration 003). Without that migration this is a no-op error.
    await supabase.rpc('snapshot_net_worth')
    const telegram = await secureTelegramWebhook().catch(() => 'failed')
    return NextResponse.json({ ok: true, telegram, pingedAt: new Date().toISOString() })
  } catch (err) {
    await alertOwner('Keep-alive', err)
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'unknown' },
      { status: 500 },
    )
  }
}
