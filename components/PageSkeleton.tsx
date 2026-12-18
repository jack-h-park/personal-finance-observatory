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
