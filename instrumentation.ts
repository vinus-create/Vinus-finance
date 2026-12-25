import type { Instrumentation } from 'next'

/** Errors no route has caught itself: a page that could not be drawn, a handler that threw. */
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  const { alertOwner } = await import('./lib/notifications/alert')
  await alertOwner(`${request.method} ${context.routePath}`, err)
}
