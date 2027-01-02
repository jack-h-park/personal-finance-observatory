import { StackedBarChart } from '@/components/charts'
import { Note } from '@/components/ui'
import type { Language } from '@/lib/i18n'
import { TAX_YEAR_GROUP_COLOR } from '@/lib/palette'
import type { GainRow } from '@/lib/tax-years/view'
import type { getPageCopy } from '@/lib/ui-copy'

const GROUPS = ['stock', 'crypto', 'gold'] as const

/** One country's yearly gains: a bar per asset group beside each other, around zero, on its own axis. */
export function GainByYearChart({
  rows,
  currency,
  copy,
  language,
}: {
  rows: GainRow[]
  currency: 'USD' | 'KRW'
  copy: ReturnType<typeof getPageCopy<'taxYears'>>['charts']
  language: Language
}) {
  const blank = rows.filter((row) => GROUPS.every((group) => row[group] == null)).map((row) => row.year)
  return (
    <>
      <StackedBarChart
        data={rows}
        xKey="year"
        series={GROUPS.map((group) => ({ key: group, label: copy[group], color: TAX_YEAR_GROUP_COLOR[group], stack: group }))}
        unit={{ kind: 'money', currency }}
        language={language}
        emptyMessage={copy.empty}
      />
      {blank.length > 0 ? <Note size="caption">{copy.noRecord(blank.join(', '))}</Note> : null}
    </>
  )
}
