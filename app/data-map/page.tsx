import { redirect } from 'next/navigation'
import { redirectWithQuery } from '@/lib/table-filter'

/** Source & Retention is the Source & Retention tab of Accounts & Sources now; the query is kept. */
export default async function DataMapRedirect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}): Promise<never> {
  redirect(redirectWithQuery('/accounts/sources', await searchParams))
}
