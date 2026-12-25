// Node 24 runs the .ts files as they are; the app also imports without .ts and with @/. Teach Node those two habits.
import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'

registerHooks({ resolve(spec, ctx, next) {
  if (ctx.parentURL?.includes('/node_modules/')) return next(spec, ctx)
  const url = spec.startsWith('@/') ? new URL(`../${spec.slice(2)}`, import.meta.url) : spec.startsWith('.') ? new URL(spec, ctx.parentURL) : null
  const file = url && ['.ts', '/index.ts'].find(end => existsSync(fileURLToPath(url) + end))
  return next(url ? url.href + (file ?? '') : spec === 'next/server' ? 'next/server.js' : spec, ctx)
} })
