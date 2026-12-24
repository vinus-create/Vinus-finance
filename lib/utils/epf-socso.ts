/**
 * Malaysian EPF (KWSP) & SOCSO/EIS contribution calculator
 * Based on official KWSP & PERKESO tables
 */

// ─── EPF ─────────────────────────────────────────────────────

/** Third Schedule: the rate applies to the top of the wage band (RM20 steps up to
 *  RM5,000, RM100 steps above, exact wage above RM20,000), rounded up to the next ringgit. */
function epfShare(wage: number, rate: number): number {
  const step = wage <= 5000 ? 20 : 100
  const base = wage > 20000 ? wage : Math.ceil(wage / step) * step
  return Math.ceil(Math.round(base * rate * 100) / 100)
}

/** EPF employee contribution: 11% */
export function calcEpfEmployee(grossWage: number): number {
  return grossWage <= 0 ? 0 : epfShare(grossWage, 0.11)
}

/** EPF employer contribution: 13% for wages ≤ RM5,000, 12% above */
export function calcEpfEmployer(grossWage: number): number {
  if (grossWage <= 0) return 0
  return epfShare(grossWage, grossWage <= 5000 ? 0.13 : 0.12)
}

// ─── SOCSO & EIS (PERKESO) ───────────────────────────────────

/** PERKESO charges the middle of each RM100 wage band. Wage ceiling RM6,000 since 1 Oct 2024. */
function perkesoWage(wage: number): number {
  return wage <= 0 ? 0 : Math.min(Math.ceil(wage / 100) * 100, 6000) - 50
}
/** Table amounts go up to the next 5 sen. */
const up5 = (n: number) => Math.ceil(Math.round(n * 2000) / 100) / 20

/** SOCSO employee share (Invalidity) 0.5% — RM29.75 at the ceiling */
export function calcSocsoEmployee(grossWage: number): number { return up5(perkesoWage(grossWage) * 0.005) }

/** LINDUNG 24 Jam 0.75% (June 2026 – May 2028), paid by the employee only.
 *  Locals are in by default and could opt out until 31 Aug 2026. */
export function calcLindung24(grossWage: number): number { return up5(perkesoWage(grossWage) * 0.0075) }

/** EIS employee share 0.2% — RM11.90 at the ceiling */
export function calcEisEmployee(grossWage: number): number { return up5(perkesoWage(grossWage) * 0.002) }

// ─── Summary ─────────────────────────────────────────────────

export interface EpfSocsoSummary {
  grossWage: number
  epfEmployee: number      // employee contributes to EPF
  epfEmployer: number      // employer contributes to EPF (informational)
  socsoEmployee: number    // SOCSO employee portion
  eisEmployee: number      // EIS employee portion
  lindung24: number        // LINDUNG 24 Jam, optional for locals
  totalDeductions: number  // epfEmployee + socsoEmployee + eisEmployee + lindung24
  netTakehome: number      // grossWage - totalDeductions
}

export function calcEpfSocso(grossWage: number, withLindung = true): EpfSocsoSummary {
  const epfEmployee = calcEpfEmployee(grossWage)
  const epfEmployer = calcEpfEmployer(grossWage)
  const socsoEmployee = calcSocsoEmployee(grossWage)
  const eisEmployee = calcEisEmployee(grossWage)
  const lindung24 = withLindung ? calcLindung24(grossWage) : 0
  const totalDeductions = epfEmployee + socsoEmployee + eisEmployee + lindung24
  return {
    grossWage,
    epfEmployee,
    epfEmployer,
    socsoEmployee,
    eisEmployee,
    lindung24,
    totalDeductions,
    netTakehome: grossWage - totalDeductions,
  }
}
