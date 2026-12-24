import type { AccountType } from '@/lib/types/app.types'

// ─── Account type config ─────────────────────────────────────

export const ACCOUNT_TYPE_CONFIG: Record<AccountType, { emoji: string; color: string }> = {
  bank:        { emoji: '🏦', color: '#3b82f6' },
  ewallet:     { emoji: '💳', color: '#10b981' },
  investment:  { emoji: '📈', color: '#8b5cf6' },
  cash:        { emoji: '💵', color: '#f59e0b' },
  credit_card: { emoji: '💳', color: '#ef4444' },
  other:       { emoji: '🏧', color: '#6b7280' },
}

// ─── Malaysian institution presets ───────────────────────────

export interface Institution {
  name: string
  type: AccountType
}

export const MY_INSTITUTIONS: Institution[] = [
  // Banks
  { name: 'Maybank',       type: 'bank' },
  { name: 'CIMB',          type: 'bank' },
  { name: 'Public Bank',   type: 'bank' },
  { name: 'RHB',           type: 'bank' },
  { name: 'Hong Leong',    type: 'bank' },
  { name: 'AmBank',        type: 'bank' },
  { name: 'Bank Islam',    type: 'bank' },
  { name: 'BSN',           type: 'bank' },
  { name: 'Affin Bank',    type: 'bank' },
  // E-Wallets
  { name: 'TNG eWallet',   type: 'ewallet' },
  { name: 'GrabPay',       type: 'ewallet' },
  { name: 'ShopeePay',     type: 'ewallet' },
  { name: 'Boost',         type: 'ewallet' },
  { name: 'BigPay',        type: 'ewallet' },
  { name: 'MAE',           type: 'ewallet' },
  // Investment
  { name: 'ASNB',          type: 'investment' },
  { name: 'Moomoo',        type: 'investment' },
  { name: 'Kenanga',       type: 'investment' },
  { name: 'Maybank Trade', type: 'investment' },
  { name: 'i-Invest',      type: 'investment' },
  { name: 'StashAway',     type: 'investment' },
]
