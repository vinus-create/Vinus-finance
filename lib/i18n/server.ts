import { cookies } from 'next/headers'
import { type LangCode, type Translations, LANG_COOKIE, DEFAULT_LANG } from './index'
import { ms } from './locales/ms'
import { en } from './locales/en'
import { zh } from './locales/zh'
import { sayer, type Say, type Words } from './say'
import { WORDS } from './words'

const LOCALES: Record<LangCode, Translations> = { ms, en, zh }
const only = (i: 0 | 1): Words => Object.fromEntries(Object.entries(WORDS).map(([zh, w]) => [zh, w[i]]))
const WORDS_IN: Record<LangCode, Words> = { zh: null, en: only(0), ms: only(1) }

export async function getServerTranslations(): Promise<{ t: Translations; lang: LangCode; L: Say; words: Words }> {
  const cookieStore = await cookies()
  const raw = cookieStore.get(LANG_COOKIE)?.value
  const lang: LangCode = (raw === 'ms' || raw === 'en' || raw === 'zh') ? raw : DEFAULT_LANG
  return { t: LOCALES[lang], lang, L: sayer(WORDS_IN[lang]), words: WORDS_IN[lang] }
}
