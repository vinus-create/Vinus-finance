import { NextRequest, NextResponse } from 'next/server'
import { createAdminToken, ADMIN_COOKIE_NAME } from '@/lib/admin/auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { safeEqual } from '@/lib/utils/webhook-auth'
import { todayMY } from '@/lib/utils/date'

const MAX_FAILS_PER_DAY = 20

export async function POST(req: NextRequest) {
  const { username, password } = await req.json()

  const expectedUser = process.env.ADMIN_USERNAME ?? 'ADMIN'
  const expectedPass = process.env.ADMIN_PASSWORD

  // Wrong passwords are counted in api_usage (tier 'admin_fail'), per Malaysia day.
  const db = createAdminClient()
  const { data: fails } = await db.from('api_usage').select('count')
    .eq('day', todayMY()).eq('tier', 'admin_fail').maybeSingle()
  if ((fails?.count ?? 0) >= MAX_FAILS_PER_DAY) {
    return NextResponse.json({ error: 'Too many attempts, try again tomorrow' }, { status: 429 })
  }

  if (
    !expectedPass || typeof password !== 'string' ||
    username?.trim().toUpperCase() !== expectedUser.toUpperCase() ||
    !safeEqual(password, expectedPass)
  ) {
    await db.rpc('increment_api_usage', { p_tier: 'admin_fail' })
    return NextResponse.json({ error: 'Invalid credentials' }, { status: 401 })
  }

  const token = createAdminToken()
  const res = NextResponse.json({ ok: true })
  res.cookies.set(ADMIN_COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 24 * 60 * 60,
    path: '/',
  })
  return res
}
