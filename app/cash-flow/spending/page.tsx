import { redirect } from 'next/navigation'
import { legacySpendingRedirect } from '@/lib/spending-links'
import { redirectWithQuery } from '@/lib/table-filter'

/**
 * Spending was this Cash Flow tab before it had its own page. middleware.ts
 * answers the old path with a 307 first; this covers a request it did not see.
 */
export default async function LegacySpendingTab({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}): Promise<never> {
  const query = new URLSearchParams(redirectWithQuery('', await searchParams).replace(/^\?/, ''))
  redirect(legacySpendingRedirect('/cash-flow/spending', query) ?? '/spending')
}
