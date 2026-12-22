import { Skeleton } from '@/components/studio-ui/ui'
import { getUiCopy } from '@/lib/ui-copy'
import type { Language } from '@/lib/i18n'

/**
 * Route loading state: the kit's Skeleton, one status named by the loading
 * copy, with four shimmer lines. The shimmer stops under reduced motion (the
 * theme's rule).
 */
export function PageSkeleton({ language }: { language: Language }) {
  return <Skeleton label={getUiCopy(language).common.loading} lines={4} />
}

/**
 * One section's loading state on a page that is already visible. `showLabel` also prints what is
 * being worked out. Leave `label` out for a placeholder inside an aria-hidden block.
 */
export function SectionSkeleton({ label = '', lines = 3, showLabel = false }: { label?: string; lines?: number; showLabel?: boolean }) {
  return (
    <div className="flex flex-col gap-3">
      {showLabel && <p aria-hidden="true" className="text-body text-ink-2">{label}</p>}
      <Skeleton label={label} lines={lines} />
    </div>
  )
}
