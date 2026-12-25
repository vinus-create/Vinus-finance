// The Chinese sentence in the code is the key: L('还有 {n} 笔', { n: 3 }).
// lib/i18n/words.ts holds its English and Malay; words.test.mjs fails when one is missing.
export type Say = (zh: string, vars?: Record<string, string | number>) => string
export type Words = Record<string, string> | null   // null = Chinese, nothing to look up

export const sayer = (words: Words): Say => (zh, vars) => {
  const s = words?.[zh] ?? zh
  return vars ? s.replace(/\{(\w+)\}/g, (all, k) => String(vars[k] ?? all)) : s
}
