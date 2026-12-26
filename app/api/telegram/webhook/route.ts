import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { parseTextTransaction, parseImageTransaction, parseVoiceAudioTransaction, type ParsedTransaction } from '@/lib/ai/parser'
import { safeEqual, telegramWebhookSecret } from '@/lib/utils/webhook-auth'
import { todayMY, nowMY } from '@/lib/utils/date'
import { loadBooks } from '@/lib/supabase/books'
import { whereItWent } from '@/lib/utils/books'
import { must } from '@/lib/utils/must'
import { encodeTxn, decodeTxn } from '@/lib/utils/telegram-callback'
import { tg, tgDownload, md, type TgButton } from '@/lib/notifications/telegram'
import { readPaidButton, dailyText, msgLang } from '@/lib/notifications/daily'
import { advanceDate } from '@/lib/utils/outlook'
import { storeReceipt, removeReceipts } from '@/lib/utils/receipt'
import { stableId } from '@/lib/utils/dedup'
import { alertOwner } from '@/lib/notifications/alert'
import { aiAllowed } from '@/lib/ai/limit'

// Allow function to run up to 60s (Vercel default = 10s, kills slow voice parsing)
export const maxDuration = 60

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN
// Written to transactions.notes, so /undo only ever removes what this bot saved
const SOURCE = 'Telegram'
// The row id comes from the chat message: a message Telegram delivers twice is saved once,
// and editing the message changes the row it made instead of adding another.
const rowId = (chatId: number, msgId: number, n = 0) => stableId('telegram', chatId, msgId, n)

// ─── Telegram API helpers ─────────────────────────────────────

const sendMsg = (chatId: number, text: string) => tg('sendMessage', { chat_id: chatId, text, parse_mode: 'Markdown' })
const editMsg = (chatId: number, msgId: number, text: string) => tg('editMessageText', { chat_id: chatId, message_id: msgId, text, parse_mode: 'Markdown' })
const answerCallback = (callbackId: string, text: string) => tg('answerCallbackQuery', { callback_query_id: callbackId, text })

async function sendConfirm(chatId: number, text: string, saveData: string, replyTo?: number): Promise<boolean> {
  const { ok } = await tg('sendMessage', { chat_id: chatId, text, ...(replyTo && { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } }), parse_mode: 'Markdown', reply_markup: { inline_keyboard: [[
    { text: '✅ Save', callback_data: `save|${saveData}` },
    { text: '❌ Discard', callback_data: 'discard' },
  ]] } })
  return ok
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const toButton = (txn: any) => encodeTxn({
  type: txn.type, amount: Number(txn.amount), category: txn.expense_category || txn.income_category || '',
  name: txn.merchant_name || txn.description || '', date: txn.transaction_date,
  ledger: txn.ledger === 'business' ? 'business' : 'personal', isTax: txn.is_tax_deductible === true,
})

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function formatPreview(txn: any): string {
  const sign = txn.type === 'income' ? '+' : '-'
  const name = md(txn.merchant_name || txn.description || '') || 'Transaction'
  const cat = txn.expense_category || txn.income_category || ''
  return `🔍 *Detected:*\n\n*${name}*\n${sign}RM ${Number(txn.amount).toFixed(2)}\n📅 ${txn.transaction_date}${txn.date_unknown ? ' ⚠️ no date on it, I used today' : ''}\n🏦 ${md(txn.account_name || 'Cash')}${cat ? `\n🏷️ ${md(cat)}` : ''}\n\n_Tap ✅ to save or ❌ to discard_`
}

// ─── Main webhook handler ─────────────────────────────────────

export async function POST(request: NextRequest) {
  // Only Telegram knows this header (registered by /api/cron/keepalive).
  if (!BOT_TOKEN || !safeEqual(request.headers.get('x-telegram-bot-api-secret-token'), telegramWebhookSecret(BOT_TOKEN))) {
    return NextResponse.json({ ok: false }, { status: 401 })
  }

  let body: Record<string, unknown>
  try { body = await request.json() } catch { return NextResponse.json({ ok: true }) }

  const supabase = createAdminClient()

  // ── Handle inline button callbacks ──────────────────────────
  const cb = body.callback_query as Record<string, unknown> | undefined
  if (cb) {
    const cbId = cb.id as string
    const cbData = cb.data as string
    const cbMsg = cb.message as Record<string, unknown>
    const chatId = (cbMsg?.chat as Record<string, unknown>)?.id as number
    const msgId = cbMsg?.message_id as number
    const fromId = (cb.from as Record<string, unknown>)?.id as number

    if (cbData === 'discard') {
      await editMsg(chatId, msgId, '❌ *Discarded*')
      await answerCallback(cbId, 'Discarded')
      return NextResponse.json({ ok: true })
    }

    if (cbData.startsWith('save|')) {
      // Answer callback immediately so the button shows feedback right away
      await answerCallback(cbId, '⏳ Saving...')

      const { data: profile } = await supabase.from('profiles').select('id').eq('telegram_id', fromId).single()
      if (!profile) {
        await editMsg(chatId, msgId, '❌ Account not linked')
        return NextResponse.json({ ok: true })
      }

      const decoded = decodeTxn(cbData.replace('save|', ''), nowMY().year)
      if (!decoded) {
        await editMsg(chatId, msgId, '❌ This button is broken, please send the receipt again')
        return NextResponse.json({ ok: true })
      }

      const photoMsg = cbMsg.reply_to_message as { message_id: number; photo?: Array<{ file_id: string }> } | undefined
      const id = rowId(chatId, photoMsg?.message_id ?? msgId)
      const row: Record<string, unknown> = {
        id,
        user_id: profile.id,
        type: decoded.type,
        amount: decoded.amount,
        currency: 'MYR',
        description: decoded.name || null,
        merchant_name: decoded.name || null,
        transaction_date: decoded.date,
        account_name: 'Cash',
        ledger: decoded.ledger,
        is_tax_deductible: decoded.isTax,
        notes: SOURCE,
      }
      if (decoded.type === 'expense') row.expense_category = decoded.category || 'other_expense'
      else if (decoded.type === 'income') row.income_category = decoded.category || 'other_income'

      const { error } = await supabase.from('transactions').upsert(row, { onConflict: 'id', ignoreDuplicates: true })
      if (error) {
        await editMsg(chatId, msgId, `❌ Save failed: ${md(error.message)}`)
      } else {
        const sign = decoded.type === 'income' ? '+' : '-'
        await editMsg(chatId, msgId,
          `💸 *Saved!*\n\n*${md(decoded.name) || 'Transaction'}*\n${sign}RM ${decoded.amount.toFixed(2)}\n📅 ${decoded.date}\n🏦 Cash\n\n_/undo to delete (10 min)_`
        )
        // the preview is a reply to the photo: keep that photo in the receipts folder
        const photos = photoMsg?.photo
        const photo = photos?.length ? await tgDownload(photos[photos.length - 1].file_id) : null
        const problem = photo && await storeReceipt(supabase, profile.id, id, photo)
        if (problem) await alertOwner('Telegram receipt photo', problem)
      }
      return NextResponse.json({ ok: true })
    }

    // ✅ on the morning reminder: same rule as the 已付 button on the home page
    const paid = readPaidButton(cbData)
    if (paid) {
      const { data: owner } = await supabase.from('profiles').select('id, locale').eq('telegram_id', fromId).maybeSingle()
      const words = dailyText(msgLang(owner?.locale))
      const { data: r } = owner
        ? await supabase.from('reminders').select('id, title, frequency').eq('id', paid.id).eq('user_id', owner.id).eq('status', 'active').eq('due_date', paid.date).maybeSingle()
        : { data: null }
      const next = r && r.frequency !== 'once' ? advanceDate(paid.date, r.frequency) : null
      // the due date is in the filter, so a second tap cannot skip a month
      const { error } = r
        ? await supabase.from('reminders').update({ ...(next ? { due_date: next } : { status: 'completed' }), updated_at: new Date().toISOString() }).eq('id', r.id).eq('due_date', paid.date)
        : { error: null }
      await answerCallback(cbId, error ? '❌' : r ? `✅ ${r.title}` : '✅')
      if (!error) {
        const rows = ((cbMsg.reply_markup as { inline_keyboard?: TgButton[][] })?.inline_keyboard ?? []).filter(row => row.every(b => b.callback_data !== cbData))
        await tg('editMessageText', {
          chat_id: chatId, message_id: msgId, reply_markup: { inline_keyboard: rows },
          text: `${cbMsg.text ?? ''}${r ? `\n✅ ${r.title} ${words.paid} · ${next ? `${words.next} ${next}` : words.done}` : ''}`,
        })
      }
      return NextResponse.json({ ok: true })
    }

    await answerCallback(cbId, '')
    return NextResponse.json({ ok: true })
  }

  // ── Handle regular messages ──────────────────────────────────
  const message = (body.message ?? body.edited_message) as Record<string, unknown> | undefined
  const edited = !body.message
  if (!message) return NextResponse.json({ ok: true })

  const chatId = (message.chat as Record<string, unknown>)?.id as number
  const fromId = (message.from as Record<string, unknown>)?.id as number
  const firstName = (message.from as Record<string, unknown>)?.first_name as string ?? 'there'
  const text = (message.text as string ?? '').trim()
  // only a corrected text means something: not a new caption under a photo, not an old command
  if (edited && (!text || text.startsWith('/'))) return NextResponse.json({ ok: true })

  // Look up user
  let profile: { id: string; full_name: string | null } | null = null
  try {
    const { data } = await supabase.from('profiles').select('id, full_name').eq('telegram_id', fromId).single()
    profile = data
  } catch { /* column may not exist */ }

  // ── /start [token] ───────────────────────────────────────────
  if (text.startsWith('/start')) {
    const token = text.slice(7).trim()   // everything after "/start "

    // Auto-link via deep-link token
    if (token && token.length > 10) {
      const { data: tokenRow } = await supabase
        .from('telegram_link_tokens')
        .select('user_id, expires_at')
        .eq('token', token)
        .single()

      if (!tokenRow) {
        await sendMsg(chatId, `❌ Invalid or expired link.\n\nGenerate a new one in Vinus Finance → Settings.`)
        return NextResponse.json({ ok: true })
      }

      if (new Date(tokenRow.expires_at) < new Date()) {
        await supabase.from('telegram_link_tokens').delete().eq('token', token)
        await sendMsg(chatId, `⏰ Link expired (15 min limit).\n\nGenerate a new one in Vinus Finance → Settings.`)
        return NextResponse.json({ ok: true })
      }

      // Link the account. One Telegram, one user: the link proves both are this person, so the newest one wins
      await must(supabase.from('profiles').update({ telegram_id: null }).eq('telegram_id', fromId).neq('id', tokenRow.user_id))
      const { error: linkErr } = await supabase.from('profiles').update({ telegram_id: fromId }).eq('id', tokenRow.user_id)
      if (linkErr) {
        await sendMsg(chatId, '❌ Could not link the account. Please try again from Settings.')
        return NextResponse.json({ ok: true })
      }
      await supabase.from('telegram_link_tokens').delete().eq('token', token)

      await sendMsg(chatId,
        `✅ *Account linked!*\n\nHi *${md(firstName)}*! Your Vinus Finance account is now connected 🎉\n\nSend me:\n• Text: \`rm15 nasi lemak\`\n• Photo: receipt 📸\n• Voice note 🎤\n\n/help for all commands`
      )
      return NextResponse.json({ ok: true })
    }

    // Normal /start (no token)
    if (profile) {
      await sendMsg(chatId,
        `👋 Welcome back *${md(profile.full_name ?? firstName)}*!\n\nSend any transaction:\n• Text: \`rm15 nasi lemak\`\n• Photo: receipt 📸\n• Voice note 🎤\n\nCommands: /undo /report /help`
      )
    } else {
      await sendMsg(chatId,
        `👋 Hi *${md(firstName)}*! I'm Vinus Finance bot 🤖\n\nTo link your account:\n1. Open Vinus Finance app\n2. Go to Settings → Connect Telegram\n3. Tap the button to auto-link`
      )
    }
    return NextResponse.json({ ok: true })
  }

  // ── Not linked ────────────────────────────────────────────────
  if (!profile) {
    await sendMsg(chatId, `❌ Account not linked.\n\nOpen Vinus Finance → Settings → Connect Telegram.`)
    return NextResponse.json({ ok: true })
  }

  const userId = profile.id

  try {
    // ── /undo ────────────────────────────────────────────────────
    if (text === '/undo') {
      const since = new Date(Date.now() - 10 * 60 * 1000).toISOString()
      const { data: last } = await supabase.from('transactions').select('created_at')
        .eq('user_id', userId).eq('notes', SOURCE).gte('created_at', since).order('created_at', { ascending: false }).limit(1).maybeSingle()
      if (last) {
        // several rows from one message were written together, so they share created_at
        const { data: gone } = await must(supabase.from('transactions').delete().eq('user_id', userId).eq('notes', SOURCE).eq('created_at', last.created_at)
          .select('receipt_url, merchant_name, description, amount'))
        await removeReceipts(supabase, gone)
        await sendMsg(chatId, `✅ Deleted:\n${(gone ?? []).map(g => `*${md(g.merchant_name || g.description || '') || 'transaction'}* RM${Number(g.amount).toFixed(2)}`).join('\n')}`)
      } else {
        await sendMsg(chatId, `❌ Nothing sent here in the last 10 minutes.`)
      }

    // ── /report ──────────────────────────────────────────────────
    } else if (text === '/report') {
      const since = todayMY(-7)
      const { data: txns } = await must(supabase.from('transactions').select('type, amount, currency, income_category, ledger, account_name, to_account_name')
        .eq('user_id', userId).gte('transaction_date', since))
      const { isBusiness, hasBusiness } = await loadBooks(supabase, userId)
      const w = whereItWent(txns ?? [], isBusiness), rm = (n: number) => `${n < 0 ? '-' : ''}RM${Math.abs(n).toFixed(2)}`
      const one = (b: { in: number; out: number; left: number }, moved: string | false) => `💰 In: ${rm(b.in)}\n${moved ? `${moved}\n` : ''}💸 Spent: ${rm(b.out)}\n📈 Left: ${rm(b.left)}`
      const mine = one(w.personal, w.toMe !== 0 && `🔄 From the shop: ${rm(w.toMe)}`)
      await sendMsg(chatId,
        `📊 *Last 7 days*\n\n${hasBusiness ? `🏪 *Shop*\n${one(w.business, w.toMe !== 0 && `🔄 Taken for myself: ${rm(w.toMe)}`)}\n\n👤 *Me*\n${mine}` : mine}\n\n📝 ${(txns ?? []).length} transactions\n\n[View full →](https://finance.vinustore.com.my/transactions)`
      )

    // ── /help ────────────────────────────────────────────────────
    } else if (text === '/help') {
      await sendMsg(chatId,
        `🤖 *Vinus Finance Bot*\n\n*Log transactions:*\n• Text: \`rm15 nasi lemak\`\n• Text: \`rm4500 gaji\`\n• Photo: send receipt 📸\n• Voice: send voice note 🎤\n\n*Commands:*\n/undo — delete last (10 min)\n/report — 7-day summary\n/help — this message`
      )

    } else if (!text.startsWith('/') && !(await aiAllowed(userId))) {
      await sendMsg(chatId, '✋ Too many messages today. Please try again tomorrow.')

    // ── Text → parse + confirm ───────────────────────────────────
    } else if (text && !text.startsWith('/')) {
      const result = await parseTextTransaction(text)
      const txns = result.transactions.filter(t => t.amount > 0)
      if (!result.success || txns.length === 0) {
        await sendMsg(chatId, `❓ Couldn't parse. Try:\n\`rm15 nasi lemak\`\n\`rm4500 salary\``)
      } else {
        // Text is usually accurate — auto-save directly
        const msgId = message.message_id as number
        const rows = txns.map((t, n) => ({ id: rowId(chatId, msgId, n), ...toRow(userId, t) }))
        let fresh = rows
        if (edited) {
          fresh = []
          for (const { id, ...row } of rows) {
            const { data } = await must(supabase.from('transactions').update(row).eq('id', id).eq('user_id', userId).select('id'))
            if (!data?.length) fresh.push({ id, ...row })
          }
          // the corrected text may name fewer things than before
          await must(supabase.from('transactions').delete().eq('user_id', userId).in('id', Array.from({ length: 10 }, (_, i) => rowId(chatId, msgId, rows.length + i))))
        }
        if (fresh.length) await must(supabase.from('transactions').upsert(fresh, { onConflict: 'id', ignoreDuplicates: true }))
        await sendMsg(chatId, formatSaved(txns, edited))
      }

    // ── Photo → confirm before saving ───────────────────────────
    } else if (message.photo) {
      await sendMsg(chatId, '📸 Processing receipt...')
      try {
        const photos = message.photo as Array<{ file_id: string; file_size?: number }>
        const largest = photos.sort((a, b) => (b.file_size ?? 0) - (a.file_size ?? 0))[0]
        const file = await tgDownload(largest.file_id)
        if (!file) throw new Error('Could not get file')
        const result = await parseImageTransaction(file.toString('base64'), 'image/jpeg')
        if (result.success && result.transactions.length > 0) {
          const txn = result.transactions[0]
          const sent = await sendConfirm(chatId, formatPreview(txn), toButton(txn), message.message_id as number)
          if (!sent) {
            // Fallback: save directly if button send failed
            await must(supabase.from('transactions').upsert({ id: rowId(chatId, message.message_id as number), ...toRow(userId, txn) }, { onConflict: 'id', ignoreDuplicates: true }))
            await sendMsg(chatId, formatSaved([txn]))
          }
        } else {
          await sendMsg(chatId, `📸 Couldn't read receipt. Try a clearer photo.`)
        }
      } catch (err) {
        await alertOwner('Telegram photo', err)
        await sendMsg(chatId, `📸 Photo processing failed. Please try again.`)
      }

    // ── Voice → confirm before saving ───────────────────────────
    } else if (message.voice || message.audio) {
      await sendMsg(chatId, '🎤 Processing voice note...')
      try {
        const audio = (message.voice ?? message.audio) as Record<string, unknown>
        const file = await tgDownload(audio.file_id as string)
        if (!file) throw new Error('Could not get audio file')
        const result = await parseVoiceAudioTransaction(file.toString('base64'), 'audio/ogg')
        if (result.success && result.transactions.length > 0) {
          const txn = result.transactions[0]
          const sent = await sendConfirm(chatId, formatPreview(txn), toButton(txn))
          if (!sent) {
            // Fallback: save directly if button send failed
            await must(supabase.from('transactions').upsert({ id: rowId(chatId, message.message_id as number), ...toRow(userId, txn) }, { onConflict: 'id', ignoreDuplicates: true }))
            await sendMsg(chatId, formatSaved([txn]))
          }
        } else {
          await sendMsg(chatId, `🎤 Couldn't understand. Try typing instead.`)
        }
      } catch (err) {
        await alertOwner('Telegram voice', err)
        await sendMsg(chatId, `🎤 Voice processing failed. Please try typing instead.`)
      }

    } else {
      await sendMsg(chatId, `Send a transaction, photo, or voice note.\n/help for all commands.`)
    }

  } catch (err) {
    await alertOwner('Telegram bot', err)
    await sendMsg(chatId, '⚠️ Something went wrong. Please try again.')
  }

  return NextResponse.json({ ok: true })
}

const toRow = (userId: string, t: ParsedTransaction) => ({
  user_id: userId, type: t.type, amount: t.amount, currency: t.currency,
  expense_category: t.expense_category, income_category: t.income_category,
  description: t.description || null, merchant_name: t.merchant_name || null,
  transaction_date: t.transaction_date, account_name: t.account_name || 'Cash',
  ledger: t.ledger || 'personal', is_tax_deductible: t.is_tax_deductible, notes: SOURCE,
})

function formatSaved(txns: ParsedTransaction[], edited = false): string {
  const blocks = txns.map(t => `*${md(t.merchant_name || t.description || '') || 'Transaction'}*\n${t.type === 'income' ? '+' : '-'}RM ${t.amount.toFixed(2)}\n📅 ${t.transaction_date}\n🏦 ${md(t.account_name || 'Cash')}`)
  return `💸 *${edited ? 'Updated' : 'Saved'}!*\n\n${blocks.join('\n\n')}\n\n_/undo to delete (10 min)_`
}
