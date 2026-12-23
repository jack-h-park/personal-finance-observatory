// Canonical source: workspace-governance/docs/ux/kit/react/loading.tsx
// Loading feedback for a React app with a client router (guidelines D28). Copy
// to components/studio-ui/; jhp-loading.js and jhp-loading.d.ts go to
// lib/studio-ui/, and jhp-loading.css beside the app's theme.
// loading-kit-version: 2
'use client'

import { useEffect, type ReactNode } from 'react'
import { initLoadingFeedback, settleLoading, type LoadingOptions } from '@/lib/studio-ui/jhp-loading'

/**
 * Render once, in the root layout. `address` is the path and query the router
 * shows now: in Next.js, `${usePathname()}?${useSearchParams()}`, inside a
 * Suspense boundary because useSearchParams needs one.
 */
export function LoadingFeedback({ address, copy }: { address: string; copy?: LoadingOptions['copy'] }) {
  // The words are read when it starts: an app that changes them remounts this with a key.
  useEffect(() => initLoadingFeedback({ router: true, copy }), []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => settleLoading(), [address])
  return null
}

/**
 * Around a route's skeleton (loading.tsx in Next.js). A fast page never shows
 * it, and the navigation counts as unfinished until it has gone. Its content is
 * decoration: the navigation is already announced once.
 */
export function RouteSkeleton({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={['jhp-loading-delayed', className].filter(Boolean).join(' ')} data-jhp-route-loading="">
      {children}
    </div>
  )
}
