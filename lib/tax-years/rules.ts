/**
 * The tax rules the page leans on, with how far each was checked. The wording of each rule is in
 * `lib/ui-copy/pages/taxYears.ts` under the same id. Only a `verified` rule may be shown without a
 * "check" mark.
 */
export type TaxRule = {
  id:
    | 'usLossLimit'
    | 'usCollectibles'
    | 'caLimit'
    | 'caCarryoverAfterMove'
    | 'usCarryoverAfterMove'
    | 'krNoCarryforward'
    | 'krNetting'
    | 'krForeignRate'
    | 'krDomesticMinorLoss'
    | 'krGoldMarket'
    | 'krCrypto'
  status: 'verified' | 'partial' | 'press' | 'check'
  url: string | null
  checkedOn: string
}

const CHECKED = '2026-12-28'

export const TAX_RULES: TaxRule[] = [
  { id: 'usLossLimit', status: 'verified', url: 'https://www.irs.gov/taxtopics/tc409', checkedOn: CHECKED },
  { id: 'usCollectibles', status: 'verified', url: 'https://www.irs.gov/taxtopics/tc409', checkedOn: CHECKED },
  { id: 'caLimit', status: 'check', url: null, checkedOn: CHECKED },
  { id: 'caCarryoverAfterMove', status: 'check', url: null, checkedOn: CHECKED },
  { id: 'usCarryoverAfterMove', status: 'check', url: null, checkedOn: CHECKED },
  { id: 'krNoCarryforward', status: 'partial', url: 'https://casenote.kr/%EB%B2%95%EB%A0%B9/%EC%86%8C%EB%93%9D%EC%84%B8%EB%B2%95/%EC%A0%9C102%EC%A1%B0', checkedOn: CHECKED },
  { id: 'krNetting', status: 'verified', url: 'https://www.nts.go.kr/nts/cm/cntnts/cntntsView.do?cntntsId=8800', checkedOn: CHECKED },
  { id: 'krForeignRate', status: 'verified', url: 'https://www.law.go.kr/LSW/lsInfoP.do?efYd=20260701&lsiSeq=280405', checkedOn: CHECKED },
  { id: 'krDomesticMinorLoss', status: 'press', url: null, checkedOn: CHECKED },
  { id: 'krGoldMarket', status: 'check', url: null, checkedOn: CHECKED },
  { id: 'krCrypto', status: 'press', url: 'https://www.hankyung.com/article/2026120257567', checkedOn: CHECKED },
]
