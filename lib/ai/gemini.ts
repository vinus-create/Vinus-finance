import { getAppConfig } from '@/lib/admin/config'
import { createAdminClient } from '@/lib/supabase/admin'
import { logUsage } from '@/lib/ai/usage-log'
import { DEFAULT_MODEL } from '@/lib/constants/ai-models'

// Gemini over plain HTTPS: one question, one answer (models.generateContent, https://ai.google.dev/api/generate-content).
// No SDK: Google stopped developing @google/generative-ai, and this is all the app needs from it.
const BASE = process.env.GEMINI_API_BASE || 'https://generativelanguage.googleapis.com'   // the local test server answers instead

export type Part = { text: string } | { inlineData: { mimeType: string; data: string } }
export interface AskOptions {
  /** 'hq' = the model chosen for voice and photos in the admin settings */
  tier?: 'standard' | 'hq'
  /** false = ordinary text; otherwise the answer is JSON */
  json?: boolean
  temperature?: number
  /** only for scripts/ai-accuracy.mjs, which compares models */
  model?: string
}

interface Reply {
  candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> }; finishReason?: string }>
  promptFeedback?: { blockReason?: string }
  usageMetadata?: { promptTokenCount?: number; totalTokenCount?: number }
  error?: { message?: string }
}

/** Worth asking again: too busy, or a hiccup on their side. A wrong key or a wrong model name stays wrong. */
const passing = (status: number) => status === 429 || status >= 500

export async function askGemini(question: string | Part[], { tier = 'standard', json = true, temperature = 0.1, model }: AskOptions = {}): Promise<string> {
  const key = process.env.GEMINI_API_KEY
  if (!key) throw new Error('GEMINI_API_KEY is not set in environment variables')
  const name = model ?? ((await getAppConfig(tier === 'hq' ? 'ai_model_hq' : 'ai_model_standard')) || DEFAULT_MODEL)
  if (!model) countCall(tier)

  const body = JSON.stringify({
    contents: [{ role: 'user', parts: typeof question === 'string' ? [{ text: question }] : question }],
    generationConfig: { temperature, ...(json && { responseMimeType: 'application/json' }) },
  })
  let problem = ''
  for (const pause of [0, 1000, 4000]) {
    if (pause) await new Promise(r => setTimeout(r, pause))
    const res = await fetch(`${BASE}/v1beta/models/${name}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body, signal: AbortSignal.timeout(150_000),
    }).catch((e: Error) => { problem = e.message; return null })
    if (!res) continue
    const reply = await res.json().catch(() => ({})) as Reply
    if (!res.ok) {
      problem = `Gemini ${res.status}: ${reply.error?.message ?? 'no reason given'}`
      if (passing(res.status)) continue
      break
    }
    // Every call goes to the AI usage dashboard. Keep this line when changing this file (see CLAUDE.md).
    try { logUsage(name, reply.usageMetadata) } catch { /* must never break the caller */ }

    const answer = reply.candidates?.[0]
    const text = answer?.content?.parts?.filter(p => !p.thought).map(p => p.text ?? '').join('') ?? ''
    // cut off in the middle: half a statement must not look like a whole one
    if (answer?.finishReason && answer.finishReason !== 'STOP') throw new Error(`Gemini stopped early (${answer.finishReason})`)
    if (!text) throw new Error(`Gemini gave no answer (${reply.promptFeedback?.blockReason ?? 'empty'})`)
    return text
  }
  throw new Error(problem)
}

// Fire-and-forget (no await) so it adds zero latency; a lost count on a crash is fine for a usage gauge.
function countCall(tier: string) {
  try {
    createAdminClient().rpc('increment_api_usage', { p_tier: tier }).then(() => {}, () => {})
  } catch { /* no service key: nothing to count */ }
}
