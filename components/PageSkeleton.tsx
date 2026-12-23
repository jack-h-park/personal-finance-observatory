import { RouteSkeleton } from '@/components/studio-ui/loading'
import { Skeleton } from '@/components/studio-ui/ui'

/**
 * Route loading state: four of the kit's shimmer lines. The kit shows them after
 * a short delay, so a fast page never flashes them, and announces the navigation
 * itself, so they carry no status of their own.
 */
export function PageSkeleton() {
  return (
    <RouteSkeleton>
      <PlaceholderLines lines={4} />
    </RouteSkeleton>
  )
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

/** Lines that only hold a place where something else carries the status. */
export function PlaceholderLines({ lines }: { lines: number }) {
  return <div aria-hidden="true"><Skeleton label="" lines={lines} /></div>
}
