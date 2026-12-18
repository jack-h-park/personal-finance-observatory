import { LinkSegmentedControl } from '@/components/LinkChips'
import type { Language } from '@/lib/i18n'
import { getPageCopy } from '@/lib/ui-copy'

export type EstimateSegment = 'us' | 'kr' | 'both'

const HREFS = {
  us: '/tax-planning/reserve',
  kr: '/tax-planning/reserve/korea',
  both: '/tax-planning/reserve/cross-border',
} as const satisfies Record<EstimateSegment, string>

/**
 * The three screens of the 2027 estimate tab, one per tax country, as link
 * segments under the Tax Planning tab row. The segment routes are not nav tabs:
 * on all three the tab row marks the 2027 estimate as current.
 */
export function EstimateSegments({ current, language }: { current: EstimateSegment; language: Language }) {
  const copy = getPageCopy('taxPlanning', language)
  return (
    <div className="mb-5">
      <LinkSegmentedControl
        label={copy.estimateSegmentsLabel}
        current={current}
        items={(['us', 'kr', 'both'] as const).map((key) => ({ key, href: HREFS[key], label: copy.estimateSegments[key] }))}
      />
    </div>
  )
}
