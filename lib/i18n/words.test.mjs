// node lib/i18n/words.test.mjs — every Chinese sentence on a screen has English and Malay, with the same {values} in it
import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import '../../scripts/ts-imports.mjs'
const { WORDS } = await import('./words.ts')

const ROOT = fileURLToPath(new URL('../../', import.meta.url)), HAN = /[\u3400-\u9fff]/
// what an AI reads, what already stands in three languages, the changelog, and the English-only admin pages
const OWN = /\.test\.|i18n|changelog|^app\/admin|^app\/global-error|^app\/api\/ai\/|^lib\/ai\/prompts|^lib\/notifications\/|^lib\/constants\/|^lib\/utils\/account-alias|(Auth)?Lang\w*Switcher/
const files = globSync(['app/**/*.{ts,tsx}', 'components/**/*.{ts,tsx}', 'lib/**/*.{ts,tsx}'], { cwd: ROOT }).map(f => f.replaceAll('\\', '/')).filter(f => !OWN.test(f))
const used = new Set(), loose = []
for (const f of files) {
  const src = readFileSync(ROOT + f, 'utf8')
  if (!HAN.test(src) && !src.includes("L('")) continue
  const sf = ts.createSourceFile(f, src, ts.ScriptTarget.Latest, true, f.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const visit = n => {
    if (ts.isJsxElement(n) && n.openingElement.getText().includes('lang="zh"')) return   // an example of spoken Chinese stays Chinese
    if (ts.isCallExpression(n) && n.expression.getText() === 'L' && ts.isStringLiteralLike(n.arguments[0])) { used.add(n.arguments[0].text); n.arguments.slice(1).forEach(visit); return }
    const text = ts.isJsxText(n) || ts.isStringLiteralLike(n) ? n.text : ts.isTemplateExpression(n) ? n.head.text + n.templateSpans.map(s => s.literal.text).join('') : ''
    if (HAN.test(text)) { if (WORDS[text]) used.add(text); else loose.push(`${f}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}  ${text.trim().slice(0, 60)}`) }   // a library message: the screen that shows it calls L(message)
    ts.forEachChild(n, visit)
  }
  visit(sf)
}
if (process.argv.includes('--list')) { console.log(JSON.stringify([...used].filter(k => !WORDS[k]), null, 0)); process.exit() }

assert.deepEqual(loose, [], 'Chinese outside L(): wrap it, or put a library message into words.ts')
assert.deepEqual([...used].filter(k => HAN.test(k) && !WORDS[k]), [], 'not translated yet: add to lib/i18n/words.ts')
assert.deepEqual(Object.keys(WORDS).filter(k => !used.has(k)), [], 'in words.ts, but no screen says it any more')
const values = s => [...new Set(s.match(/\{\w+\}/g) ?? [])].sort().join()
for (const [zh, both] of Object.entries(WORDS)) for (const s of both) {
  assert.ok(s.trim() && !HAN.test(s), `${zh}: "${s}"`)
  assert.equal(values(s), values(zh), `${zh}: the {values} differ`)
}
console.log(`words: ${Object.keys(WORDS).length} sentences in three languages`)
