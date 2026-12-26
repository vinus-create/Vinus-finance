'use client'

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import PageHeader from '@/components/layout/PageHeader'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { createClient } from '@/lib/supabase/client'
import { calcEpfSocso, calcLindung24 } from '@/lib/utils/epf-socso'
import { calcPcb } from '@/lib/utils/tax-calc'
import type { Account } from '@/lib/types/app.types'
import { cn } from '@/lib/utils'
import { todayMY } from '@/lib/utils/date'
import { Icon, IconTile, ic } from '@/components/ui/icon'
import { useLang } from '@/lib/i18n/LanguageProvider'
import { must } from '@/lib/utils/must'

// ── Toggle helper ─────────────────────────────────────────────
function Toggle({ active, onClick, disabled }: { active: boolean; onClick: () => void; disabled?: boolean }) {
  return (
    <button onClick={onClick} disabled={disabled}
      className={`relative w-10 h-5 rounded-full transition-colors ${active ? 'bg-emerald-500' : 'bg-muted-foreground/30'} ${disabled ? 'opacity-40' : ''}`}>
      <span className={`absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${active ? 'translate-x-5' : ''}`} />
    </button>
  )
}

export default function PayslipPage() {
  const { L } = useLang()
  const router = useRouter()
  const [grossSalary, setGrossSalary] = useState('')
  const [isMarried, setIsMarried] = useState(false)
  const [accountName, setAccountName] = useState('')
  const [accounts, setAccounts] = useState<Account[]>([])
  const [txDate, setTxDate] = useState(() => todayMY())
  const [employer, setEmployer] = useState('')

  // Toggles
  const [recSalary, setRecSalary] = useState(true)
  const [recEpf, setRecEpf] = useState(true)
  const [recSocso, setRecSocso] = useState(true)
  const [recEis, setRecEis] = useState(true)
  const [lindung, setLindung] = useState(true)
  const [recPcb, setRecPcb] = useState(false)
  const [addToKwsp, setAddToKwsp] = useState(true)

  const [saving, setSaving] = useState(false)
  const [success, setSuccess] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const load = async () => {
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return
      // Load accounts
      const { data: accts } = await supabase.from('accounts').select('*').eq('user_id', user.id).eq('is_active', true).order('created_at')
      if (accts?.length) {
        setAccounts(accts as Account[])
        setAccountName(accts[0]!.name)
      }
      // Load profile for marital status
      const { data: profile } = await supabase.from('profiles').select('marital_status').eq('id', user.id).single()
      if ((profile as { marital_status?: string | null })?.marital_status === 'married') setIsMarried(true)
    }
    load()
  }, [])

  const gross = parseFloat(grossSalary) || 0
  const epf = calcEpfSocso(gross, lindung)
  const pcb = calcPcb(gross, epf.epfEmployee, isMarried)
  const netTakehome = epf.netTakehome - pcb.monthlyPcb
  // EPF is the owner's own savings: with an EPF account it is moved there, not spent
  const epfAccount = accounts.find(a => /\b(epf|kwsp)\b/i.test(a.name))?.name ?? null

  async function handleRecord() {
    if (!gross || gross <= 0) { setError(L('请输入月薪金额')); return }
    if (!accountName) { setError(L('请选择户口')); return }
    setSaving(true); setError(null)

    try {
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) throw new Error(L('请重新登录'))

      const desc = employer.trim() || L('月薪')

      const base = { user_id: user.id, currency: 'MYR', account_name: accountName, transaction_date: txDate, ledger: 'personal', is_tax_deductible: false,
        expense_category: null as string | null, income_category: null as string | null, to_account_name: null as string | null }
      const spend = (amount: number, expense_category: string, merchant_name: string, note: string) =>
        ({ ...base, type: 'expense', amount, expense_category, merchant_name, description: `${note} - ${desc}` })
      const rows = [
        recSalary && { ...base, type: 'income', amount: gross, income_category: 'salary', merchant_name: desc, description: L('月薪 - {desc}', { desc }) },
        recEpf && (epfAccount
          ? { ...base, type: 'transfer', amount: epf.epfEmployee, to_account_name: epfAccount, merchant_name: 'KWSP/EPF', description: L('EPF 雇员 11% - {desc}', { desc }) }
          : spend(epf.epfEmployee, 'epf_kwsp', 'KWSP/EPF', L('EPF 雇员 11%'))),
        recSocso && spend(epf.socsoEmployee, 'socso_perkeso', 'PERKESO/SOCSO', 'SOCSO 0.5%'),
        recSocso && lindung && spend(epf.lindung24, 'socso_perkeso', 'PERKESO/LINDUNG 24 Jam', 'LINDUNG 24 Jam 0.75%'),
        recEis && spend(epf.eisEmployee, 'socso_perkeso', 'EIS/PERKESO', 'EIS 0.2%'),
        recPcb && pcb.monthlyPcb > 0 && spend(pcb.monthlyPcb, 'income_tax', 'LHDN/PCB', L('PCB 月扣税')),
      ].filter(r => r !== false)
      if (rows.length === 0) throw new Error(L('请至少选一项'))
      // One insert: either the whole payslip is saved or none of it. The DB trigger moves the balances.
      const { error: insErr } = await supabase.from('transactions').insert(rows)
      if (insErr) throw new Error(insErr.message)

      // Without an EPF account the total is still tracked as a holding
      if (addToKwsp && !epfAccount) {
        const { data: existing } = await must(supabase.from('stock_holdings').select('id, shares').eq('user_id', user.id).eq('ticker', 'KWSP-EPF').maybeSingle())
        const { error: epfErr } = existing
          ? await supabase.from('stock_holdings').update({ shares: Number(existing.shares) + epf.epfEmployee, updated_at: new Date().toISOString() }).eq('id', existing.id)
          : await supabase.from('stock_holdings').insert({
            user_id: user.id, ticker: 'KWSP-EPF',
            company_name: 'Kumpulan Wang Simpanan Pekerja (EPF)',
            asset_type: 'mutual_fund', shares: epf.epfEmployee,
            avg_cost_price: 1.00, currency: 'MYR',
            notes: 'Auto-tracked EPF contributions', is_active: true,
          })
        if (epfErr) toast.error(L('工资已记录，但 EPF 持仓没有更新'))
      }

      setSuccess(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : L('保存失败，请重试'))
    } finally {
      setSaving(false)
    }
  }

  if (success) {
    return (
      <div>
        <PageHeader title={L('月薪管理')} showBack />
        <div className="px-4 py-16 text-center space-y-4">
          <p className=""><IconTile e="🎉" className="size-20 rounded-3xl text-4xl" /></p>
          <p className="text-xl font-bold">{L('工资记录完成！')}</p>
          <p className="text-sm text-muted-foreground">{L('所有选定的收支已成功写入账本')}</p>
          <div className="grid grid-cols-2 gap-3 mt-6">
            <Button variant="outline" onClick={() => { setSuccess(false); setGrossSalary('') }}>{L('再记一次')}</Button>
            <Button className="bg-emerald-700 hover:bg-emerald-800 text-white" onClick={() => router.push('/dashboard')}>{L('回到主页')}</Button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div>
      <PageHeader title={L('月薪管理')} showBack />
      <div className="px-4 mt-4 pb-24 space-y-4">

        {/* ── Inputs ── */}
        <div className="p-4 rounded-2xl bg-card border border-border space-y-4">
          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">{L('薪资信息')}</p>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <p className="text-xs text-muted-foreground mb-1">{L('月薪（税前，RM） *')}</p>
              <Input type="number" min="0" step="100" value={grossSalary}
                onChange={e => setGrossSalary(e.target.value)} placeholder={L('例：5000')} className="h-11 text-base" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground mb-1">{L('日期')}</p>
              <Input type="date" aria-label={L('日期')} value={txDate} onChange={e => setTxDate(e.target.value)} className="h-11" />
            </div>
          </div>

          <div>
            <p className="text-xs text-muted-foreground mb-1">{L('雇主名称（可选）')}</p>
            <Input value={employer} onChange={e => setEmployer(e.target.value)} placeholder={L('例：Vinus Tech Sdn Bhd')} className="h-11" />
          </div>

          <div>
            <p className="text-xs text-muted-foreground mb-2">{L('婚姻状态（影响 PCB 计算）')}</p>
            <div className="flex gap-2">
              {([{ v: false, label: L('💙 单身') }, { v: true, label: L('💍 已婚') }] as { v: boolean; label: string }[]).map(opt => (
                <button key={String(opt.v)} onClick={() => setIsMarried(opt.v)}
                  className={cn('px-4 py-2 rounded-xl border text-sm font-medium transition-colors',
                    isMarried === opt.v ? 'bg-emerald-700 border-emerald-700 text-white' : 'border-border hover:bg-muted text-muted-foreground')}>
                  {ic(opt.label)}
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="text-xs text-muted-foreground mb-2">{L('入账户口')}</p>
            <div className="flex flex-wrap gap-2">
              {accounts.map(a => (
                <button key={a.id} onClick={() => setAccountName(a.name)}
                  className={cn('px-3 py-1.5 rounded-xl border text-xs font-medium transition-colors',
                    accountName === a.name ? 'bg-emerald-700 border-emerald-700 text-white' : 'border-border hover:bg-muted text-muted-foreground')}>
                  {a.name}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* ── Breakdown (only when salary entered) ── */}
        {gross > 0 && (
          <div className="p-4 rounded-2xl bg-blue-50 dark:bg-blue-950/20 border border-blue-200 dark:border-blue-800 space-y-3">
            <p className="text-xs font-semibold text-blue-700 dark:text-blue-400"><Icon e="🏦" />{' '}{L('薪资明细')}</p>

            <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
              {/* Left column */}
              <div className="space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">{L('月薪（税前）')}</span>
                  <span className="font-medium">RM {epf.grossWage.toLocaleString('en-MY', { minimumFractionDigits: 2 })}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">{L('EPF 雇员 (11%)')}</span>
                  <span className="font-medium text-blue-600">−RM {epf.epfEmployee.toFixed(2)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">SOCSO (0.5%)</span>
                  <span className="font-medium text-blue-600">−RM {epf.socsoEmployee.toFixed(2)}</span>
                </div>
                {lindung && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">LINDUNG 24 (0.75%)</span>
                    <span className="font-medium text-blue-600">−RM {epf.lindung24.toFixed(2)}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-muted-foreground">EIS (0.2%)</span>
                  <span className="font-medium text-blue-600">−RM {epf.eisEmployee.toFixed(2)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">{L('PCB 月扣税')}</span>
                  <span className="font-medium text-orange-700">
                    {pcb.monthlyPcb > 0 ? `−RM ${pcb.monthlyPcb.toFixed(2)}` : 'RM 0'}
                  </span>
                </div>
                <div className="flex justify-between border-t border-blue-200 pt-1.5 mt-1">
                  <span className="font-semibold">{L('到手工资')}</span>
                  <span className="font-bold text-emerald-700">RM {netTakehome.toFixed(2)}</span>
                </div>
              </div>
              {/* Right column */}
              <div className="space-y-1.5 text-[11px] text-muted-foreground">
                <div className="flex justify-between">
                  <span>{L('雇主 EPF ({x}%)', { x: gross <= 5000 ? 13 : 12 })}</span>
                  <span>+RM {epf.epfEmployer.toFixed(2)}</span>
                </div>
                <div className="flex justify-between">
                  <span>{L('EPF 合计')}</span>
                  <span>RM {(epf.epfEmployee + epf.epfEmployer).toFixed(2)}</span>
                </div>
                <div className="mt-2 pt-2 border-t border-blue-200 space-y-1">
                  <p className="font-medium">{L('PCB 估算依据')}</p>
                  <div className="flex justify-between"><span>{L('年收入')}</span><span>RM {pcb.annualGross.toLocaleString('en-MY')}</span></div>
                  <div className="flex justify-between"><span>{L('应税收入')}</span><span>RM {pcb.chargeableIncome.toLocaleString('en-MY')}</span></div>
                  <div className="flex justify-between font-medium text-orange-700"><span>{L('年税额')}</span><span>RM {pcb.annualTax.toFixed(2)}</span></div>
                </div>
              </div>
            </div>

            {/* ── Record toggles ── */}
            <div className="space-y-2 border-t border-blue-200 pt-3">
              <p className="text-[11px] font-semibold text-blue-700 dark:text-blue-400 uppercase tracking-wide">{L('选择要记录的项目')}</p>
              {[
                { label: L('💰 记录工资收入'), sub: `+RM ${gross.toFixed(2)} → ${accountName || L('户口')}`, active: recSalary, toggle: () => setRecSalary(v => !v) },
                epfAccount
                  ? { label: L('🏦 EPF 存进公积金户口'), sub: L('RM {epfEmployee} → {epfAccount}（自己的储蓄，不算支出）', { epfEmployee: epf.epfEmployee.toFixed(2), epfAccount }), active: recEpf, toggle: () => setRecEpf(v => !v) }
                  : { label: L('🏦 EPF 记为支出'), sub: L('−RM {epfEmployee} 从 {x}', { epfEmployee: epf.epfEmployee.toFixed(2), x: accountName || L('户口') }), active: recEpf, toggle: () => setRecEpf(v => !v) },
                ...(epfAccount ? [] : [{ label: L('📈 EPF 记入投资组合'), sub: L('RM {epfEmployee} → KWSP-EPF 持仓', { epfEmployee: epf.epfEmployee.toFixed(2) }), active: addToKwsp, toggle: () => setAddToKwsp(v => !v) }]),
                { label: L('🛡️ SOCSO 记为支出'), sub: `−RM ${epf.socsoEmployee.toFixed(2)}`, active: recSocso, toggle: () => setRecSocso(v => !v) },
                { label: L('🕐 有参加 LINDUNG 24 Jam'), sub: L('−RM {gross}，本地员工可以选择不参加，看你的薪水单', { gross: calcLindung24(gross).toFixed(2) }), active: lindung, toggle: () => setLindung(v => !v) },
                { label: L('📋 EIS 记为支出'), sub: `−RM ${epf.eisEmployee.toFixed(2)}`, active: recEis, toggle: () => setRecEis(v => !v) },
                { label: L('🏛️ PCB 月扣税记为支出'), sub: pcb.monthlyPcb > 0 ? `−RM ${pcb.monthlyPcb.toFixed(2)}` : L('月薪未达扣税门槛'), active: recPcb, toggle: () => setRecPcb(v => !v), disabled: pcb.monthlyPcb === 0 },
              ].map((item: { label: string; sub: string; active: boolean; toggle: () => void; disabled?: boolean }) => (
                <label key={item.label} className={`flex items-center justify-between cursor-pointer ${item.disabled ? 'opacity-40' : ''}`}>
                  <div>
                    <p className="text-xs font-medium">{ic(item.label)}</p>
                    <p className="text-[11px] text-muted-foreground">{item.sub}</p>
                  </div>
                  <Toggle active={item.active} onClick={item.toggle} disabled={item.disabled} />
                </label>
              ))}
            </div>
          </div>
        )}

        {error && <p className="text-xs text-red-600">{error}</p>}

        <Button
          onClick={handleRecord}
          disabled={saving || gross <= 0}
          className="w-full h-12 bg-emerald-700 hover:bg-emerald-800 text-white font-semibold"
        >
          {ic(saving ? L('⏳ 记录中...') : L('💾 一键记录本月工资'))}
        </Button>

        <p className="text-[11px] text-center text-muted-foreground">
          {L('记录后将在「交易记录」和「投资」中看到对应条目')}
        </p>
      </div>
    </div>
  )
}
