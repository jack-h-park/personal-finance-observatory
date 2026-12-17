import { redirect } from 'next/navigation'
import { redirectWithQuery } from '@/lib/table-filter'

/** Spending is the Spending tab of Cash Flow now; the query is kept. */
export default async function SpendingRedirect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}): Promise<never> {
  redirect(redirectWithQuery('/cash-flow/spending', await searchParams))
}
