import { NextResponse, type NextRequest } from 'next/server'
import { spendingPilotEnabled } from '@/lib/adapters/spending-gate'
import { legacySpendingRedirect } from '@/lib/spending-links'

// The spending pages are served only where a ledger or private snapshot is configured.
// A page cannot answer 404 itself: app/loading.tsx wraps every route in a
// Suspense boundary, so the response has started with 200 by the time a page or
// nested layout calls notFound(). Rewriting here, before rendering, to a path no
// route matches makes Next serve app/not-found.tsx with a real 404.
export const SPENDING_DISABLED_PATH = '/_spending-disabled'

export function middleware(request: NextRequest) {
  if (!spendingPilotEnabled()) return NextResponse.rewrite(new URL(SPENDING_DISABLED_PATH, request.url))
  // Old links move here for the same reason: a page's redirect() would also
  // come after the 200, and the browser would follow a meta refresh instead.
  const moved = legacySpendingRedirect(request.nextUrl.pathname, request.nextUrl.searchParams)
  if (moved) {
    // nextUrl carries the host the browser asked for; only the path and query change.
    const target = request.nextUrl.clone()
    const [pathname, search = ''] = moved.split('?')
    target.pathname = pathname
    target.search = search
    return NextResponse.redirect(target, 307)
  }
  return NextResponse.next()
}

export const config = {
  matcher: ['/spending', '/spending/:path*', '/cash-flow/spending'],
  // The gate reads the filesystem, which the default edge runtime cannot.
  runtime: 'nodejs',
}
