export type CapitalGainNetting = {
  netShortGainUsd: number
  netLongGainUsd: number
  taxableShortGainUsd: number
  taxableLongGainUsd: number
  /** The part of taxableLongGainUsd that is collectible gain (gold): taxed at up to 28%. */
  taxableCollectibleGainUsd: number
  netCapitalLossUsd: number
  ordinaryLossDeductionUsd: number
  projectedLossCarryforwardUsd: number
}

export type UsTaxEstimate = {
  year: number
  method: 'progressive-mfj' | 'screening-rate-fallback'
  ordinaryIncomeUsd: number
  federalTaxableIncomeBeforeGainsUsd: number
  netting: CapitalGainNetting
  federalShortTermTaxUsd: number
  federalLongTermTaxUsd: number
  federalRegularTaxUsd: number
  totalFederalRegularTaxLiabilityUsd: number
  niitTaxUsd: number
  stateTaxUsd: number
  taxBeforeForeignTaxCreditUsd: number
  foreignSourceIncomeUsd: number
  foreignTaxCreditLimitUsd: number
  foreignTaxCreditAvailableUsd: number
  foreignTaxCreditAllowedUsd: number
  taxAfterForeignTaxCreditUsd: number
  assumptions: {
    filingStatus: string
    federalStandardDeductionUsd: number
    californiaStandardDeductionUsd: number
    niitThresholdUsd: number
    federalBracketBasis: string
    californiaBracketBasis: string
  }
}

type ProgressiveBracket = { upTo: number; rate: number }

type FederalMfjSchedule = {
  brackets: ProgressiveBracket[]
  standardDeductionUsd: number
  zeroRateCeilingUsd: number
  fifteenRateCeilingUsd: number
}

/** The most federal tax takes of a collectible's long-term gain. */
const COLLECTIBLE_RATE_CAP = 0.28

const bracketRates = [0.1, 0.12, 0.22, 0.24, 0.32, 0.35, 0.37]

function mfjSchedule(ceilings: number[], standardDeductionUsd: number, zeroRateCeilingUsd: number, fifteenRateCeilingUsd: number): FederalMfjSchedule {
  return {
    brackets: bracketRates.map((rate, index) => ({ upTo: ceilings[index] ?? Number.POSITIVE_INFINITY, rate })),
    standardDeductionUsd,
    zeroRateCeilingUsd,
    fifteenRateCeilingUsd,
  }
}

// Published schedules: Rev. Proc. 2025-32 (2026) and Rev. Proc. 2026-35 sections 3.01, 3.03 and 3.15 (2027).
const FEDERAL_MFJ_SCHEDULES: Record<number, FederalMfjSchedule> = {
  2026: mfjSchedule([24_800, 100_800, 211_400, 403_550, 512_450, 768_700], 32_200, 98_900, 613_700),
  2027: mfjSchedule([25_600, 104_050, 218_250, 416_650, 529_100, 793_650], 33_200, 102_100, 633_600),
}
const FIRST_PUBLISHED_FEDERAL_YEAR = 2026
const LAST_PUBLISHED_FEDERAL_YEAR = 2027

// The published schedule for the year, or the nearest published one to project from.
function federalScheduleFor(year: number) {
  const baseYear = Math.min(Math.max(year, FIRST_PUBLISHED_FEDERAL_YEAR), LAST_PUBLISHED_FEDERAL_YEAR)
  return { baseYear, schedule: FEDERAL_MFJ_SCHEDULES[baseYear], published: baseYear === year }
}

const CALIFORNIA_2025_MFJ: ProgressiveBracket[] = [
  { upTo: 22_158, rate: 0.01 },
  { upTo: 52_528, rate: 0.02 },
  { upTo: 82_904, rate: 0.04 },
  { upTo: 115_084, rate: 0.06 },
  { upTo: 145_448, rate: 0.08 },
  { upTo: 742_958, rate: 0.093 },
  { upTo: 891_542, rate: 0.103 },
  { upTo: 1_485_906, rate: 0.113 },
  { upTo: Number.POSITIVE_INFINITY, rate: 0.123 },
]

function nonNegative(value: number) {
  return Number.isFinite(value) ? Math.max(value, 0) : 0
}

function inflationFactor(year: number, baseYear: number, annualPct: number) {
  return Math.pow(1 + Math.max(annualPct, -99) / 100, year - baseYear)
}

function inflateBrackets(brackets: ProgressiveBracket[], factor: number) {
  return brackets.map((bracket) => ({
    upTo: Number.isFinite(bracket.upTo) ? bracket.upTo * factor : bracket.upTo,
    rate: bracket.rate,
  }))
}

function progressiveTax(income: number, brackets: ProgressiveBracket[]) {
  const taxable = nonNegative(income)
  let previous = 0
  let tax = 0
  for (const bracket of brackets) {
    const amount = Math.max(Math.min(taxable, bracket.upTo) - previous, 0)
    tax += amount * bracket.rate
    if (taxable <= bracket.upTo) break
    previous = bracket.upTo
  }
  return tax
}

function incrementalProgressiveTax(baseIncome: number, additionalIncome: number, brackets: ProgressiveBracket[]) {
  if (additionalIncome <= 0) return 0
  return progressiveTax(baseIncome + additionalIncome, brackets) - progressiveTax(baseIncome, brackets)
}

/**
 * The federal and state tax that deducting a net capital loss from ordinary income takes off.
 * The capital-gain estimate does not include it, so it is reported on its own. The filing status
 * and state fallbacks are those of estimateUsCapitalGainTax; NIIT is not affected.
 */
export function lossDeductionSavingUsd({
  year,
  filingStatus,
  stateCode,
  ordinaryIncomeUsd,
  deductionUsd,
  federalBracketInflationPct = 2.5,
  californiaBracketInflationPct = 2.5,
  fallbackFederalShortRatePct = 24,
  fallbackStateRatePct = 9.3,
}: {
  year: number
  filingStatus: string
  stateCode: string
  ordinaryIncomeUsd: number
  deductionUsd: number
  federalBracketInflationPct?: number
  californiaBracketInflationPct?: number
  fallbackFederalShortRatePct?: number
  fallbackStateRatePct?: number
}) {
  // With no ordinary income there is nothing for the loss to come off.
  const deducted = Math.min(nonNegative(deductionUsd), nonNegative(ordinaryIncomeUsd))
  if (deducted === 0) return 0
  const status = filingStatus.toUpperCase()
  const isMfj = status === 'MFJ' || status === 'MARRIED_FILING_JOINTLY'
  const savedOn = (standardDeductionUsd: number, brackets: ProgressiveBracket[]) => {
    const taxable = Math.max(ordinaryIncomeUsd - standardDeductionUsd, 0)
    return progressiveTax(taxable, brackets) - progressiveTax(Math.max(taxable - deducted, 0), brackets)
  }

  let federal = deducted * (fallbackFederalShortRatePct / 100)
  let state = deducted * (fallbackStateRatePct / 100)
  if (isMfj) {
    const { baseYear, schedule } = federalScheduleFor(year)
    const factor = inflationFactor(year, baseYear, federalBracketInflationPct)
    federal = savedOn(schedule.standardDeductionUsd * factor, inflateBrackets(schedule.brackets, factor))
    if (stateCode.toUpperCase() === 'CA') {
      const californiaFactor = inflationFactor(year, 2025, californiaBracketInflationPct)
      const californiaDeduction = 11_412 * californiaFactor
      const taxable = Math.max(ordinaryIncomeUsd - californiaDeduction, 0)
      // California's extra 1% above one million.
      state = savedOn(californiaDeduction, inflateBrackets(CALIFORNIA_2025_MFJ, californiaFactor)) +
        (Math.max(taxable - 1_000_000, 0) - Math.max(taxable - deducted - 1_000_000, 0)) * 0.01
    }
  }
  return federal + state
}

export function netUsCapitalGains({
  shortGainUsd,
  longGainUsd,
  ytdShortGainUsd = 0,
  ytdLongGainUsd = 0,
  shortLossCarryoverUsd = 0,
  longLossCarryoverUsd = 0,
  ordinaryLossDeductionLimitUsd = 3_000,
  collectibleLongGainUsd = 0,
  ytdCollectibleLongGainUsd = 0,
}: {
  shortGainUsd: number
  longGainUsd: number
  ytdShortGainUsd?: number
  ytdLongGainUsd?: number
  shortLossCarryoverUsd?: number
  longLossCarryoverUsd?: number
  ordinaryLossDeductionLimitUsd?: number
  /** The part of longGainUsd (planned) that is collectible gain; the rest is stock. */
  collectibleLongGainUsd?: number
  /** The part of ytdLongGainUsd that is collectible gain. */
  ytdCollectibleLongGainUsd?: number
}): CapitalGainNetting {
  const netShortGainUsd = shortGainUsd + ytdShortGainUsd - Math.abs(shortLossCarryoverUsd)
  const netLongGainUsd = longGainUsd + ytdLongGainUsd - Math.abs(longLossCarryoverUsd)
  let taxableShortGainUsd = Math.max(netShortGainUsd, 0)
  let taxableLongGainUsd = Math.max(netLongGainUsd, 0)

  if (netShortGainUsd > 0 && netLongGainUsd < 0) {
    taxableShortGainUsd = Math.max(netShortGainUsd + netLongGainUsd, 0)
    taxableLongGainUsd = 0
  } else if (netShortGainUsd < 0 && netLongGainUsd > 0) {
    taxableShortGainUsd = 0
    taxableLongGainUsd = Math.max(netShortGainUsd + netLongGainUsd, 0)
  }

  // Schedule D order: a long-term loss carryover and a net short-term loss reduce the collectible
  // (28%) gain first; what is left cannot exceed the long-term gain that is taxed at all.
  const collectibleNetUsd =
    collectibleLongGainUsd + ytdCollectibleLongGainUsd - Math.abs(longLossCarryoverUsd) - Math.max(-netShortGainUsd, 0)
  const taxableCollectibleGainUsd = Math.min(Math.max(collectibleNetUsd, 0), taxableLongGainUsd)

  const netCapitalLossUsd = Math.max(-(netShortGainUsd + netLongGainUsd), 0)
  const ordinaryLossDeductionUsd = Math.min(netCapitalLossUsd, nonNegative(ordinaryLossDeductionLimitUsd))
  return {
    netShortGainUsd,
    netLongGainUsd,
    taxableShortGainUsd,
    taxableLongGainUsd,
    taxableCollectibleGainUsd,
    netCapitalLossUsd,
    ordinaryLossDeductionUsd,
    projectedLossCarryforwardUsd: Math.max(netCapitalLossUsd - ordinaryLossDeductionUsd, 0),
  }
}

function federalLongTermTax(baseTaxableIncomeUsd: number, longTermGainUsd: number, year: number, inflationPct: number) {
  if (longTermGainUsd <= 0) return 0
  const { baseYear, schedule } = federalScheduleFor(year)
  const factor = inflationFactor(year, baseYear, inflationPct)
  const zeroRateCeiling = schedule.zeroRateCeilingUsd * factor
  const fifteenRateCeiling = schedule.fifteenRateCeilingUsd * factor
  const zeroRateAmount = Math.min(longTermGainUsd, Math.max(zeroRateCeiling - baseTaxableIncomeUsd, 0))
  const remainingAfterZero = longTermGainUsd - zeroRateAmount
  const fifteenRateAmount = Math.min(
    remainingAfterZero,
    Math.max(fifteenRateCeiling - Math.max(baseTaxableIncomeUsd, zeroRateCeiling), 0)
  )
  const twentyRateAmount = Math.max(remainingAfterZero - fifteenRateAmount, 0)
  return fifteenRateAmount * 0.15 + twentyRateAmount * 0.2
}

export function estimateUsCapitalGainTax({
  year,
  filingStatus,
  stateCode,
  ordinaryIncomeUsd,
  shortGainUsd,
  longGainUsd,
  ytdShortGainUsd = 0,
  ytdLongGainUsd = 0,
  shortLossCarryoverUsd = 0,
  longLossCarryoverUsd = 0,
  ordinaryLossDeductionLimitUsd = 3_000,
  collectibleLongGainUsd = 0,
  ytdCollectibleLongGainUsd = 0,
  federalBracketInflationPct = 2.5,
  californiaBracketInflationPct = 2.5,
  fallbackFederalShortRatePct = 24,
  fallbackFederalLongRatePct = 15,
  fallbackStateRatePct = 9.3,
  niitRatePct = 3.8,
  foreignSourceIncomeUsd = 0,
  foreignTaxPaidUsd = 0,
  foreignTaxCreditCarryoverUsd = 0,
}: {
  year: number
  filingStatus: string
  stateCode: string
  ordinaryIncomeUsd: number
  shortGainUsd: number
  longGainUsd: number
  ytdShortGainUsd?: number
  ytdLongGainUsd?: number
  shortLossCarryoverUsd?: number
  longLossCarryoverUsd?: number
  ordinaryLossDeductionLimitUsd?: number
  /** The part of longGainUsd that is collectible gain (physical gold and gold funds). */
  collectibleLongGainUsd?: number
  /** The part of ytdLongGainUsd that is collectible gain. */
  ytdCollectibleLongGainUsd?: number
  federalBracketInflationPct?: number
  californiaBracketInflationPct?: number
  fallbackFederalShortRatePct?: number
  fallbackFederalLongRatePct?: number
  fallbackStateRatePct?: number
  niitRatePct?: number
  foreignSourceIncomeUsd?: number
  foreignTaxPaidUsd?: number
  foreignTaxCreditCarryoverUsd?: number
}): UsTaxEstimate {
  const normalizedStatus = filingStatus.toUpperCase()
  const isMfj = normalizedStatus === 'MFJ' || normalizedStatus === 'MARRIED_FILING_JOINTLY'
  const { baseYear: federalBaseYear, schedule: federalSchedule, published: federalPublished } = federalScheduleFor(year)
  const federalFactor = inflationFactor(year, federalBaseYear, federalBracketInflationPct)
  const federalStandardDeductionUsd = federalSchedule.standardDeductionUsd * federalFactor
  const californiaFactor = inflationFactor(year, 2025, californiaBracketInflationPct)
  const californiaStandardDeductionUsd = 11_412 * californiaFactor
  const federalTaxableIncomeBeforeGainsUsd = Math.max(ordinaryIncomeUsd - federalStandardDeductionUsd, 0)
  const netting = netUsCapitalGains({
    shortGainUsd,
    longGainUsd,
    ytdShortGainUsd,
    ytdLongGainUsd,
    shortLossCarryoverUsd,
    longLossCarryoverUsd,
    ordinaryLossDeductionLimitUsd,
    collectibleLongGainUsd,
    ytdCollectibleLongGainUsd,
  })

  const federalBrackets = inflateBrackets(federalSchedule.brackets, federalFactor)
  const federalShortTermTaxUsd = isMfj
    ? incrementalProgressiveTax(
        federalTaxableIncomeBeforeGainsUsd,
        netting.taxableShortGainUsd,
        federalBrackets
      )
    : netting.taxableShortGainUsd * (fallbackFederalShortRatePct / 100)
  // The collectible part is taxed at the ordinary rates it falls in, none above 28%, stacked on the
  // ordinary income and short-term gain; the stock part of the long-term gain sits above it.
  const collectibleGainUsd = netting.taxableCollectibleGainUsd
  const stockLongGainUsd = netting.taxableLongGainUsd - collectibleGainUsd
  const federalLongTermTaxUsd = isMfj
    ? incrementalProgressiveTax(
        federalTaxableIncomeBeforeGainsUsd + netting.taxableShortGainUsd,
        collectibleGainUsd,
        federalBrackets.map((bracket) => ({ ...bracket, rate: Math.min(bracket.rate, COLLECTIBLE_RATE_CAP) }))
      ) +
      federalLongTermTax(
        federalTaxableIncomeBeforeGainsUsd + netting.taxableShortGainUsd + collectibleGainUsd,
        stockLongGainUsd,
        year,
        federalBracketInflationPct
      )
    : collectibleGainUsd * (Math.min(fallbackFederalShortRatePct / 100, COLLECTIBLE_RATE_CAP)) +
      stockLongGainUsd * (fallbackFederalLongRatePct / 100)
  const federalRegularTaxUsd = federalShortTermTaxUsd + federalLongTermTaxUsd
  const totalFederalRegularTaxLiabilityUsd =
    (isMfj
      ? progressiveTax(federalTaxableIncomeBeforeGainsUsd, federalBrackets)
      : federalTaxableIncomeBeforeGainsUsd * (fallbackFederalShortRatePct / 100)) + federalRegularTaxUsd
  const positiveInvestmentIncomeUsd = netting.taxableShortGainUsd + netting.taxableLongGainUsd
  const niitThresholdUsd = isMfj ? 250_000 : normalizedStatus === 'MFS' ? 125_000 : 200_000
  const niitTaxUsd =
    Math.min(positiveInvestmentIncomeUsd, Math.max(ordinaryIncomeUsd + positiveInvestmentIncomeUsd - niitThresholdUsd, 0)) *
    (niitRatePct / 100)

  const stateGainUsd = positiveInvestmentIncomeUsd
  let stateTaxUsd = stateGainUsd * (fallbackStateRatePct / 100)
  let californiaBracketBasis = 'Configured screening state rate'
  if (stateCode.toUpperCase() === 'CA' && isMfj) {
    const californiaTaxableIncomeBeforeGainsUsd = Math.max(ordinaryIncomeUsd - californiaStandardDeductionUsd, 0)
    const californiaBrackets = inflateBrackets(CALIFORNIA_2025_MFJ, californiaFactor)
    stateTaxUsd = incrementalProgressiveTax(californiaTaxableIncomeBeforeGainsUsd, stateGainUsd, californiaBrackets)
    const millionaireTaxBase = Math.max(californiaTaxableIncomeBeforeGainsUsd - 1_000_000, 0)
    const millionaireTaxWithGains = Math.max(californiaTaxableIncomeBeforeGainsUsd + stateGainUsd - 1_000_000, 0)
    stateTaxUsd += (millionaireTaxWithGains - millionaireTaxBase) * 0.01
    californiaBracketBasis = `2025 FTB MFJ schedule projected ${californiaBracketInflationPct.toFixed(2)}% annually`
  }

  const taxBeforeForeignTaxCreditUsd = federalRegularTaxUsd + niitTaxUsd + stateTaxUsd
  const totalTaxableIncomeUsd = federalTaxableIncomeBeforeGainsUsd + positiveInvestmentIncomeUsd
  const cappedForeignSourceIncomeUsd = Math.min(nonNegative(foreignSourceIncomeUsd), positiveInvestmentIncomeUsd)
  const foreignTaxCreditLimitUsd =
    totalTaxableIncomeUsd > 0
      ? totalFederalRegularTaxLiabilityUsd * Math.min(cappedForeignSourceIncomeUsd / totalTaxableIncomeUsd, 1)
      : 0
  const foreignTaxCreditAvailableUsd = nonNegative(foreignTaxPaidUsd) + nonNegative(foreignTaxCreditCarryoverUsd)
  const foreignTaxCreditAllowedUsd = Math.min(foreignTaxCreditAvailableUsd, foreignTaxCreditLimitUsd)

  return {
    year,
    method: isMfj ? 'progressive-mfj' : 'screening-rate-fallback',
    ordinaryIncomeUsd,
    federalTaxableIncomeBeforeGainsUsd,
    netting,
    federalShortTermTaxUsd,
    federalLongTermTaxUsd,
    federalRegularTaxUsd,
    totalFederalRegularTaxLiabilityUsd,
    niitTaxUsd,
    stateTaxUsd,
    taxBeforeForeignTaxCreditUsd,
    foreignSourceIncomeUsd: cappedForeignSourceIncomeUsd,
    foreignTaxCreditLimitUsd,
    foreignTaxCreditAvailableUsd,
    foreignTaxCreditAllowedUsd,
    taxAfterForeignTaxCreditUsd: Math.max(taxBeforeForeignTaxCreditUsd - foreignTaxCreditAllowedUsd, 0),
    assumptions: {
      filingStatus: normalizedStatus,
      federalStandardDeductionUsd,
      californiaStandardDeductionUsd,
      niitThresholdUsd,
      federalBracketBasis: isMfj
        ? federalPublished
          ? `${federalBaseYear} IRS MFJ schedule`
          : `${federalBaseYear} IRS MFJ schedule projected ${federalBracketInflationPct.toFixed(2)}% annually ${year > federalBaseYear ? 'after' : 'before'} ${federalBaseYear}`
        : 'Configured screening federal rates',
      californiaBracketBasis,
    },
  }
}
