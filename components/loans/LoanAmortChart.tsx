'use client'

import { useState, useMemo } from 'react'
import {
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, Legend,
} from 'recharts'
import { calcFullAmortization } from '@/lib/utils/loan-math'
import { useLang } from '@/lib/i18n/LanguageProvider'
import type { Loan } from '@/lib/types/app.types'
import { Icon } from '@/components/ui/icon'

interface Props {
  loan: Loan
}

function fmtRM(n: number) {
  if (n >= 1000) return `RM ${(n / 1000).toFixed(0)}k`
  return `RM ${n.toFixed(0)}`
}

interface ChartPoint {
  month: number
  balance: number
  cumPrincipal: number
  cumInterest: number
  principal: number
  interest: number
}

function downsample(rows: ChartPoint[], step: number): ChartPoint[] {
  return rows.filter((_, i) => i % step === 0 || i === rows.length - 1)
}

export default function LoanAmortChart({ loan }: Props) {
  const { L } = useLang()
  const [open, setOpen] = useState(false)

  const rows = useMemo(() => {
    return calcFullAmortization(
      loan.principal_amount,
      loan.interest_rate,
      loan.tenure_months,
      loan.interest_method,
    )
  }, [loan.principal_amount, loan.interest_rate, loan.tenure_months, loan.interest_method])

  // Build chart data: cumulative principal paid, cumulative interest paid, balance
  const chartData = useMemo((): ChartPoint[] => {
    let cumPrincipal = 0
    let cumInterest = 0
    const step = loan.tenure_months > 120 ? 3 : loan.tenure_months > 60 ? 2 : 1
    const points: ChartPoint[] = rows.map((r) => {
      cumPrincipal += r.principal
      cumInterest += r.interest
      return {
        month: r.month,
        balance: r.balance,
        cumPrincipal: Math.round(cumPrincipal),
        cumInterest: Math.round(cumInterest),
        principal: r.principal,
        interest: r.interest,
      }
    })
    return step > 1 ? downsample(points, step) : points
  }, [rows, loan.tenure_months])

  // Months-paid marker for current position
  const monthsPaid = loan.tenure_months - (loan.remaining_months ?? loan.tenure_months)

  const totalInterest = rows.reduce((s, r) => s + r.interest, 0)
  const totalPrincipal = loan.principal_amount
  const interestRatio = (totalInterest / (totalPrincipal + totalInterest) * 100).toFixed(1)

  const labelBalance = L('余额'), labelPrincipal = L('累计本金'), labelInterest = L('累计利息')
  const labelToggle = open ? L('收起 ▲') : L('本金 vs 利息详情 ▼')

  return (
    <div className="border-t border-border pt-2 mt-1">
      <button
        onClick={() => setOpen(v => !v)}
        className="w-full text-xs text-muted-foreground hover:text-foreground flex items-center justify-between py-1 transition-colors"
      >
        <span><Icon e="📊" /> {labelToggle}</span>
        {!open && totalInterest > 0 && (
          <span className="text-orange-700 font-medium">
            {L('利息占 {interestRatio}%', { interestRatio })}
          </span>
        )}
      </button>

      {open && (
        <div className="mt-3 space-y-3">
          {/* Summary pills */}
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/30">
              <p className="text-[11px] text-muted-foreground">{labelPrincipal}</p>
              <p className="text-xs font-bold text-emerald-700">
                RM {totalPrincipal.toLocaleString('en-MY', { minimumFractionDigits: 0 })}
              </p>
            </div>
            <div className="p-2 rounded-lg bg-orange-50 dark:bg-orange-950/30">
              <p className="text-[11px] text-muted-foreground">{labelInterest}</p>
              <p className="text-xs font-bold text-orange-700">
                RM {Math.round(totalInterest).toLocaleString('en-MY')}
              </p>
            </div>
            <div className="p-2 rounded-lg bg-muted">
              <p className="text-[11px] text-muted-foreground">{L('利息比例')}</p>
              <p className="text-xs font-bold">{interestRatio}%</p>
            </div>
          </div>

          {/* Area chart */}
          <div className="h-48">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id={`gradBalance-${loan.id}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10b981" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id={`gradInterest-${loan.id}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#f97316" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="#f97316" stopOpacity={0} />
                  </linearGradient>
                </defs>

                <CartesianGrid strokeDasharray="3 3" stroke="currentColor" strokeOpacity={0.06} />

                <XAxis
                  dataKey="month"
                  tick={{ fontSize: 9 }}
                  tickFormatter={m => L('第 {n} 月', { n: m })}
                  interval="preserveStartEnd"
                  stroke="currentColor"
                  strokeOpacity={0.2}
                />
                <YAxis
                  tick={{ fontSize: 9 }}
                  tickFormatter={fmtRM}
                  width={44}
                  stroke="currentColor"
                  strokeOpacity={0.2}
                />
                <Tooltip
                  contentStyle={{ fontSize: 11, borderRadius: 8, border: '1px solid hsl(var(--border))' }}
                  formatter={(value) => [
                    `RM ${Number(value).toLocaleString('en-MY', { minimumFractionDigits: 2 })}`,
                  ]}
                  labelFormatter={m => L('第 {n} 月', { n: Number(m) })}
                />
                <Legend
                  wrapperStyle={{ fontSize: 10, paddingTop: 4 }}
                  iconType="circle"
                  iconSize={8}
                />

                {/* Balance line */}
                <Area
                  type="monotone"
                  dataKey="balance"
                  name={labelBalance}
                  stroke="#10b981"
                  strokeWidth={2}
                  fill={`url(#gradBalance-${loan.id})`}
                  dot={false}
                  activeDot={{ r: 3 }}
                />

                {/* Cumulative interest */}
                <Area
                  type="monotone"
                  dataKey="cumInterest"
                  name={labelInterest}
                  stroke="#f97316"
                  strokeWidth={2}
                  fill={`url(#gradInterest-${loan.id})`}
                  dot={false}
                  activeDot={{ r: 3 }}
                />

                {/* Months-paid reference line (render as a tiny rect if > 0) */}
                {monthsPaid > 0 && chartData.find(d => d.month === monthsPaid) && (
                  <Area
                    type="monotone"
                    dataKey="cumPrincipal"
                    name={labelPrincipal}
                    stroke="#6366f1"
                    strokeWidth={1.5}
                    strokeDasharray="4 2"
                    fill="none"
                    dot={false}
                    activeDot={{ r: 3 }}
                  />
                )}
              </AreaChart>
            </ResponsiveContainer>
          </div>

          {/* Current position note */}
          {monthsPaid > 0 && (
            <p className="text-[11px] text-center text-muted-foreground">
              {L('已还 {paid} 个月，剩余 {left} 个月', { paid: monthsPaid, left: loan.remaining_months ?? 0 })}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
