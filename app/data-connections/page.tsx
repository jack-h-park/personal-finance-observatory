import { redirect } from 'next/navigation'
import { redirectWithQuery } from '@/lib/table-filter'

/** Data Connections is the Connections tab of Accounts & Sources now; the query (`?country=kr`) is kept. */
export default async function DataConnectionsRedirect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}): Promise<never> {
  redirect(redirectWithQuery('/accounts/connections', await searchParams))
}
