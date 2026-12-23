import { NextResponse, type NextRequest } from 'next/server'
import { spendingPilotEnabled } from '@/lib/adapters/spending-gate'
import { legacySpendingRedirect } from '@/lib/spending-links'

// The spending pages are served only where a ledger or private snapshot is configured.
// A page cannot answer 404 itself: app/loading.tsx wraps every route in a
// Suspense boundary, so the response has started with 200 by the time a page or
// nested layout calls notFound(). Rewriting here, before rendering, to a path no
// route matches makes Next serve app/not-found.tsx with a real 404.
export const SPENDING_DISABLED_PATH = '/_spending-disabled'

/**
 * The origin the browser asked for. The server listens on 127.0.0.1 behind the
 * gateway, and next start builds request.url and nextUrl from that listener
 * (https://localhost:3101), not from the Host header, so a redirect built on
 * them sends the browser to a loopback address. The gateway passes the Host
 * header through and sets X-Forwarded-Proto.
 */
export function publicOrigin(request: NextRequest): string {
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host')
  const proto = request.headers.get('x-forwarded-proto')
  if (!host || !/^[a-z0-9.-]+(:\d{1,5})?$/i.test(host)) return request.nextUrl.origin
  const scheme = proto === 'http' || proto === 'https' ? proto : request.nextUrl.protocol.replace(':', '')
  return `${scheme}://${host}`
}

export function middleware(request: NextRequest) {
  if (!spendingPilotEnabled()) return NextResponse.rewrite(new URL(SPENDING_DISABLED_PATH, request.url))
  // Old links move here for the same reason: a page's redirect() would also
  // come after the 200, and the browser would follow a meta refresh instead.
  const moved = legacySpendingRedirect(request.nextUrl.pathname, request.nextUrl.searchParams)
  if (moved) return NextResponse.redirect(new URL(moved, publicOrigin(request)), 307)
  return NextResponse.next()
}

export const config = {
  matcher: ['/spending', '/spending/:path*', '/cash-flow/spending', '/accounts/spending-intake'],
  // The gate reads the filesystem, which the default edge runtime cannot.
  runtime: 'nodejs',
}
