import { NextResponse, type NextRequest } from 'next/server'
import { spendingPilotEnabled } from '@/lib/adapters/spending-gate'

// The spending tab is served only where a ledger or private snapshot is configured.
// The page cannot answer 404 itself: app/loading.tsx wraps every route in a
// Suspense boundary, so the response has started with 200 by the time a page or
// nested layout calls notFound(). Rewriting here, before rendering, to a path no
// route matches makes Next serve app/not-found.tsx with a real 404.
export const SPENDING_DISABLED_PATH = '/_spending-disabled'

export function middleware(request: NextRequest) {
  if (spendingPilotEnabled()) return NextResponse.next()
  return NextResponse.rewrite(new URL(SPENDING_DISABLED_PATH, request.url))
}

export const config = {
  matcher: ['/cash-flow/spending'],
  // The gate reads the filesystem, which the default edge runtime cannot.
  runtime: 'nodejs',
}
