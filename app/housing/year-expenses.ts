import type { HousingBases } from '@/lib/adapters/housing-income'
import { fmtKrw } from '@/lib/format'
import type { getPageCopy } from '@/lib/ui-copy'

type LeadCopy = ReturnType<typeof getPageCopy<'housing'>>['affordable']['lead']

/** How the 2023 basis's expenses were worked out, for both housing tabs: the source, then what was left out. */
export function yearExpenseNotes(copy: LeadCopy, info: Pick<HousingBases['koreaInfo'], 'cardDetail' | 'oneOffKrw' | 'oneOffs'>): string[] {
  return [
    info.cardDetail ? copy.expensesYearCards : copy.expensesYear,
    ...(info.oneOffs.length ? [copy.oneOffs(fmtKrw(info.oneOffKrw), info.oneOffs.map((o) => o.label).join(' · '))] : []),
  ]
}
