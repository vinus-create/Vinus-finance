// ─── Malaysian Income Tax Calculator (YA 2025 / YA 2026) ───────────────
// Based on LHDN BE Form (employment income). Caps and shared limits checked on 2026-12-25 against
// form TP1 (1/2026): https://www.hasil.gov.my/wp-content/uploads/bi-tp1-form-2026-1.pdf

export interface TaxBracket {
  from: number
  to: number
  rate: number
  cumulative: number  // tax on income up to `from`
}

// Resident rates since YA 2023, the same up to YA 2026.
// Budget 2027 proposes changes from YA 2027 (70k–100k 18 %, individual relief RM12,000,
// 30 % from RM1m): update here and in calcTaxSummary/calcPcb once gazetted.
export const TAX_BRACKETS: TaxBracket[] = [
  { from: 0,         to: 5_000,     rate: 0,  cumulative: 0 },
  { from: 5_000,     to: 20_000,    rate: 1,  cumulative: 0 },
  { from: 20_000,    to: 35_000,    rate: 3,  cumulative: 150 },
  { from: 35_000,    to: 50_000,    rate: 6,  cumulative: 600 },
  { from: 50_000,    to: 70_000,    rate: 11, cumulative: 1_500 },
  { from: 70_000,    to: 100_000,   rate: 19, cumulative: 3_700 },
  { from: 100_000,   to: 400_000,   rate: 25, cumulative: 9_400 },
  { from: 400_000,   to: 600_000,   rate: 26, cumulative: 84_400 },
  { from: 600_000,   to: 2_000_000, rate: 28, cumulative: 136_400 },
  { from: 2_000_000, to: Infinity,  rate: 30, cumulative: 528_400 },
]

export function calcIncomeTax(chargeableIncome: number): number {
  if (chargeableIncome <= 0) return 0
  const bracket = [...TAX_BRACKETS].reverse().find(b => chargeableIncome > b.from)
  if (!bracket) return 0
  const taxInBracket = (chargeableIncome - bracket.from) * (bracket.rate / 100)
  return Math.round((bracket.cumulative + taxInBracket) * 100) / 100
}

// ─── LHDN Tax Reliefs (YA 2025 BE Form) ──────────────────────
// YA2025 changes (Belanjawan 2025):
//   medical_insurance 3,000 → 4,000 · disabled_self 6,000 → 7,000
//   child_disabled 6,000 → 8,000 · housing_loan_interest → 7,000 (home ≤RM500k;
//   RM5,000 for RM500k–750k, YA2025–2027) · parents medical now incl. grandparents
//   · vaccination expanded to all MOH-approved vaccines

export interface ReliefMeta {
  category: string
  label: string
  cap: number | null   // null = unlimited (e.g. zakat)
  description: string
  autoFromTxn: boolean // can be auto-populated from transactions
  since?: number       // first year of assessment, when the relief is newer than this app
}

export const RELIEF_META: ReliefMeta[] = [
  // Individual
  { category: 'individual_self',       label: 'Diri Sendiri',                   cap: 9_000,  description: 'Pelepasan individu asas', autoFromTxn: false },
  // Insurance & EPF
  { category: 'life_insurance_epf',    label: 'Insurans Hayat + KWSP',          cap: 7_000,  description: 'Gabungan premium insurans hayat dan caruman KWSP', autoFromTxn: true },
  { category: 'epf_voluntary',         label: 'KWSP Sukarela (i-Saraan/i-Suri)',cap: 3_000,  description: 'Caruman sukarela ke KWSP (dalam had RM7,000 di atas)', autoFromTxn: true },
  { category: 'medical_insurance',     label: 'Insurans Perubatan & Pendidikan', cap: 4_000,  description: 'Premium insurans kesihatan/pendidikan (YA2025: naik ke RM4,000)', autoFromTxn: true },
  { category: 'private_retirement',    label: 'KWSP / PRS Sukarela',            cap: 3_000,  description: 'Skim Persaraan Swasta (PRS)', autoFromTxn: false },
  { category: 'socso_voluntary',       label: 'PERKESO Sukarela',               cap: 350,    description: 'Caruman PERKESO sukarela', autoFromTxn: true },
  // Medical
  { category: 'medical_expenses',      label: 'Perubatan Ibu Bapa / Datuk Nenek', cap: 8_000,  description: 'Kos perubatan ibu bapa & datuk nenek (YA2025 diperluas)', autoFromTxn: false },
  { category: 'serious_illness',       label: 'Penyakit Serius / OKU Diri',     cap: 10_000, description: 'Kos rawatan penyakit serius / OKU diri/pasangan/anak', autoFromTxn: true },
  { category: 'dental',                label: 'Pergigian',                      cap: 1_000,  description: 'Pemeriksaan dan rawatan gigi', autoFromTxn: false },
  { category: 'disability_equipment',  label: 'Peralatan OKU',                  cap: 6_000,  description: 'Peralatan sokongan asas untuk OKU', autoFromTxn: false },
  { category: 'mental_health',         label: 'Kesihatan Mental',               cap: 1_000,  description: 'Kos pemeriksaan/rawatan kesihatan mental', autoFromTxn: true },
  { category: 'vaccination',           label: 'Vaksinasi Diri & Keluarga',      cap: 1_000,  description: 'Kos vaksinasi (diri, pasangan, anak)', autoFromTxn: true },
  { category: 'complete_medical_exam', label: 'Pemeriksaan Perubatan Penuh',    cap: 1_000,  description: 'Kos pemeriksaan perubatan menyeluruh', autoFromTxn: true },
  // Education
  { category: 'self_education',        label: 'Pendidikan Diri',                cap: 7_000,  description: 'Yuran pengajian/kursus peningkatan kemahiran', autoFromTxn: true },
  { category: 'sspn',                  label: 'SSPN Net Simpanan',              cap: 8_000,  description: 'Simpanan Skim Simpanan Pendidikan Nasional', autoFromTxn: false },
  // Lifestyle
  { category: 'lifestyle',             label: 'Gaya Hidup (Buku, Internet, dll)', cap: 2_500, description: 'Buku, majalah, langganan internet, komputer, kursus', autoFromTxn: true },
  { category: 'lifestyle_additional',  label: 'Gaya Hidup Tambahan (Sukan)',    cap: 1_000,  description: 'Peralatan sukan, yuran gym, pendaftaran pertandingan', autoFromTxn: true },
  { category: 'domestic_tourism',      label: 'Pelancongan Domestik',           cap: 1_000,  description: 'Bayaran masuk pusat pelancongan dan program seni budaya (mulai TT 2026)', autoFromTxn: false, since: 2026 },
  { category: 'ev_charging',           label: 'Kemudahan Pengecas EV',          cap: 2_500,  description: 'Kos pemasangan kemudahan pengecas kenderaan elektrik', autoFromTxn: false },
  // Family
  { category: 'spouse',                label: 'Pasangan',                       cap: 4_000,  description: 'Pelepasan untuk pasangan (tiada pendapatan)', autoFromTxn: false },
  { category: 'child_unmarried_18',    label: 'Anak Bawah 18 Tahun',            cap: null,  description: 'RM2,000 setiap anak yang tidak berkahwin bawah 18 tahun', autoFromTxn: false },
  { category: 'child_student',         label: 'Anak Pelajar IPT',               cap: null,  description: 'RM8,000 setiap anak yang belajar di institusi pengajian tinggi', autoFromTxn: false },
  { category: 'child_disabled',        label: 'Anak OKU',                       cap: null,  description: 'RM8,000 setiap anak yang kurang upaya', autoFromTxn: false },
  { category: 'breastfeeding',         label: 'Penyusuan Susu Ibu',             cap: 1_000,  description: 'Peralatan penyusuan (anak bawah 2 tahun)', autoFromTxn: false },
  { category: 'childcare_fees',        label: 'Yuran Pusat Jagaan / Tadika',    cap: 3_000,  description: 'Yuran pusat jagaan atau tadika berdaftar (YA2026: anak hingga 12 tahun)', autoFromTxn: false },
  // Housing & Zakat
  { category: 'housing_loan_interest', label: 'Faedah Pinjaman Perumahan',      cap: 7_000,  description: 'Faedah pinjaman rumah pertama ≤RM500k (RM5,000 untuk RM500k–750k), YA2025–2027', autoFromTxn: true },
  { category: 'zakat_fitrah',          label: 'Zakat / Fitrah',                 cap: null,   description: 'Rebat: ditolak terus daripada cukai', autoFromTxn: false },
  { category: 'disabled_self',         label: 'OKU Diri Sendiri',               cap: 7_000,  description: 'Pelepasan tambahan untuk individu OKU (YA2025: naik ke RM7,000)', autoFromTxn: false },
]

export const RELIEF_MAP = Object.fromEntries(RELIEF_META.map(r => [r.category, r]))

// Reliefs that share one LHDN limit on top of their own caps. The small group comes before the one it sits in.
const SHARED_CAPS: Array<[string[], number]> = [
  [['life_insurance_epf', 'epf_voluntary'], 7_000],
  [['mental_health', 'complete_medical_exam'], 1_000],
  [['serious_illness', 'dental', 'mental_health', 'vaccination', 'complete_medical_exam'], 10_000],
]

/** What each relief counts for after its own limit and the limits it shares. Zakat is a rebate on the tax itself (calcTaxSummary), so it is not in here. */
export function countedReliefs(reliefs: { category: string; claimed_amount: number }[]): Map<string, number> {
  const claimed = new Map<string, number>()
  for (const r of reliefs) {
    if (r.category === 'zakat_fitrah') continue
    const cap = RELIEF_MAP[r.category]?.cap ?? Infinity
    claimed.set(r.category, Math.min((claimed.get(r.category) ?? 0) + r.claimed_amount, cap))
  }
  for (const [group, cap] of SHARED_CAPS) {
    let over = group.reduce((s, c) => s + (claimed.get(c) ?? 0), 0) - cap
    for (const c of group) {
      const cut = Math.min(Math.max(0, over), claimed.get(c) ?? 0)
      claimed.set(c, (claimed.get(c) ?? 0) - cut)
      over -= cut
    }
  }
  return claimed
}
export const totalRelief = (reliefs: { category: string; claimed_amount: number }[]): number => [...countedReliefs(reliefs).values()].reduce((s, n) => s + n, 0)

export interface TaxSummary {
  grossIncome: number
  totalRelief: number
  chargeableIncome: number
  /** RM400 (+RM400 for a spouse without income) up to RM35,000 chargeable, plus zakat */
  rebate: number
  estimatedTax: number
  effectiveRate: number
}

const lowIncomeRebate = (chargeable: number, spouse: boolean) => chargeable > 35_000 ? 0 : spouse ? 800 : 400

export function calcTaxSummary(
  grossIncome: number,
  reliefs: { category: string; claimed_amount: number }[]
): TaxSummary {
  // Everyone gets the RM9,000 individual relief, whether or not it was typed in
  const all = reliefs.some(r => r.category === 'individual_self') ? reliefs : [...reliefs, { category: 'individual_self', claimed_amount: 9_000 }]
  const relief = totalRelief(all)
  const chargeable = Math.max(0, grossIncome - relief)
  const before = calcIncomeTax(chargeable)
  const zakat = all.filter(r => r.category === 'zakat_fitrah').reduce((s, r) => s + r.claimed_amount, 0)
  const rebate = Math.min(before, lowIncomeRebate(chargeable, all.some(r => r.category === 'spouse')) + zakat)
  const tax = Math.round((before - rebate) * 100) / 100
  return {
    grossIncome,
    totalRelief: relief,
    chargeableIncome: chargeable,
    rebate,
    estimatedTax: tax,
    effectiveRate: grossIncome > 0 ? (tax / grossIncome) * 100 : 0,
  }
}

// ─── PCB (monthly tax deduction) ─────────────────────────────

export interface PcbSummary {
  annualGross: number
  epfRelief: number          // 11% EPF, but the relief stops at RM4,000 a year
  chargeableIncome: number
  annualTax: number          // after the low-income rebate
  monthlyPcb: number         // up to the next 5 sen; nothing is deducted under RM10
}

/** Estimate from a steady monthly wage. No bonus, children, zakat or TP1 claims. */
export function calcPcb(grossMonthly: number, epfMonthly: number, isMarried = false): PcbSummary {
  const annualGross = grossMonthly * 12
  const epfRelief = Math.min(epfMonthly * 12, 4_000)
  const chargeableIncome = Math.max(0, annualGross - epfRelief - 9_000 - (isMarried ? 4_000 : 0))
  const annualTax = Math.max(0, calcIncomeTax(chargeableIncome) - lowIncomeRebate(chargeableIncome, isMarried))
  const monthly = Math.ceil(Math.round(annualTax / 12 * 2000) / 100) / 20
  return { annualGross, epfRelief, chargeableIncome, annualTax, monthlyPcb: monthly < 10 ? 0 : monthly }
}
