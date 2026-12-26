import { shrinkPhoto } from './receipt'
import type { Say } from '@/lib/i18n/say'
import type { IngestSaveRequest } from '@/lib/types/ingest.types'

/** Vercel refuses request bodies over 4.5 MB before our code sees them; the form around the file needs a little room. */
export const MAX_UPLOAD = 4.4 * 1024 * 1024
export const MAX_UPLOAD_MB = '4.4'

const tooBig = (L: Say) => L('这个文件太大（最大 {mb} MB）。可以改用拍照，或在银行网站下载较小的版本', { mb: MAX_UPLOAD_MB })

/** Our own errors are JSON; the platform's (too big, too slow) are a page of text, and a lost connection is none at all. */
async function call(url: string, init: RequestInit, L: Say) {
  const res = await fetch(url, init).catch(() => null)
  if (!res) throw new Error(L('网络断了，请再试一次'))
  const data = await res.json().catch(() => null)
  if (!data) throw new Error(res.status === 413 ? tooBig(L) : L('服务器没有回应（{status}），请再试一次', { status: res.status }))
  return { status: res.status, data }
}

/** A photo that is too big is made smaller first; a PDF cannot be. Throws a sentence the user can act on. */
export async function ingestFile(type: 'pdf' | 'image' | 'investment' | 'voice' | 'sheet', file: File, L: Say, extra: Record<string, string> = {}) {
  let body = file
  if (file.size > MAX_UPLOAD) {
    if (!file.type.startsWith('image/')) throw new Error(tooBig(L))
    const small = await shrinkPhoto(file, 2600, 0.85)   // sharper than a receipt: statements have small print
    body = new File([small], file.name.replace(/\.\w+$/, '.jpg'), { type: 'image/jpeg' })
  }
  const fd = new FormData()
  fd.set('type', type)
  fd.set('file', body)
  for (const [k, v] of Object.entries(extra)) fd.set(k, v)
  return call('/api/ingest', { method: 'POST', body: fd }, L)
}

export const saveImport = (payload: IngestSaveRequest, L: Say) =>
  call('/api/ingest/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }, L)
