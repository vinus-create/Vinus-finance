// Single source of truth for selectable Gemini models.
// Both the admin UI (AdminSettingsClient) and the save-route whitelist read this,
// so adding a model here is the only change needed. Shutdown dates: https://ai.google.dev/gemini-api/docs/deprecations
// scripts/ai-accuracy.mjs compares them on made-up statements with known answers.
export const MODELS = [
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite', desc: 'Default. Successor of 3.1 Flash Lite.' },
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', desc: 'Stronger and about 3 to 5 times the price. For voice and hard-to-read photos.' },
  { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash Lite', desc: 'Google switches it off on 7 May 2027.' },
]

export const DEFAULT_MODEL = MODELS[0].id
export const ALLOWED_MODEL_IDS = MODELS.map(m => m.id)
