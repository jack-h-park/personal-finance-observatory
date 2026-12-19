import { CommonLabel } from '@/components/LanguageProvider'
import { LinkSegmentedControl } from '@/components/LinkChips'
import { TREND_RANGES, type TrendRange } from '@/lib/trend-ranges'

/**
 * The 1M…All period choice, as links that keep the page's other query parameters (`hrefFor`).
 * A card-toolbar period is a single choice, so it is a segmented control (docs/ui-guide.md,
 * "Chip groups"). The period codes read the same in both languages; `all` shows the shared word for All.
 * Every call site puts it alone in a card header, outside any ChipGroup, so `label` names the group
 * for assistive technology (the common word for Period).
 */
export function TrendRangeLinks({ selected, hrefFor, label }: { selected: TrendRange; hrefFor: (key: TrendRange['key']) => string; label: string }) {
  return (
    <LinkSegmentedControl
      items={TREND_RANGES.map((range) => ({ key: range.key, href: hrefFor(range.key), label: range.key === 'all' ? <CommonLabel label="all" /> : range.label }))}
      current={selected.key}
      label={label}
    />
  )
}
