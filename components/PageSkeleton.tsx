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

/** One section's loading state on a page that is already visible: what is being worked out, and its place. */
export function SectionSkeleton({ label, lines = 3 }: { label: string; lines?: number }) {
  return (
    <div className="flex flex-col gap-3">
      <p aria-hidden="true" className="text-body text-ink-2">{label}</p>
      <Skeleton label={label} lines={lines} />
    </div>
  )
}

/** Lines that only hold a place beside a SectionSkeleton, which carries the status. */
export function PlaceholderLines({ lines }: { lines: number }) {
  return <div aria-hidden="true"><Skeleton label="" lines={lines} /></div>
}
