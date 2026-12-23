'use client'

import { usePathname, useSearchParams } from 'next/navigation'
import { LoadingFeedback } from '@/components/studio-ui/loading'

/** The Studio loading feedback (guidelines D28), told which address the router shows. Mounted once in the root layout. */
export function RouteLoading() {
  return <LoadingFeedback address={`${usePathname()}?${useSearchParams()}`} />
}
