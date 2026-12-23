'use client'

import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useRef, useTransition } from 'react'
import { finishLoading, startLoading } from '@/lib/studio-ui/jhp-loading'

/**
 * Whether `href` is another view than the address on screen. A push to the same
 * path and query never ends in a change of address, so its loading line would
 * have nothing to finish it.
 */
export function isOtherView(href: string, current: string): boolean {
  const to = new URL(href, current)
  const from = new URL(current)
  return to.pathname + to.search !== from.pathname + from.search
}

/** `router.push` for code that navigates, such as a chart: links show the loading line by themselves. */
export function useViewPush() {
  const router = useRouter()
  return useCallback((href: string, options?: { scroll?: boolean }) => {
    if (isOtherView(href, window.location.href)) startLoading()
    router.push(href, options)
  }, [router])
}

/**
 * `router.refresh` for a switch that changes what every page shows (currency,
 * assets, language). The address stays the same, so the end of the refresh
 * finishes the loading line. Background polling calls `router.refresh` itself.
 */
export function useViewRefresh() {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const started = useRef(false)
  useEffect(() => {
    if (isPending || !started.current) return
    started.current = false
    finishLoading()
  }, [isPending])
  return useCallback(() => {
    started.current = true
    startLoading()
    startTransition(() => router.refresh())
  }, [router])
}
