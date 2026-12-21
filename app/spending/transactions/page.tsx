import { SpendingScreen, type SpendingSearch } from '../view'
import { routeMetadata } from '@/lib/page-names'
export const dynamic = 'force-dynamic'
export const generateMetadata = routeMetadata('/spending/transactions')
export default function SpendingTransactionsPage(props: { searchParams: Promise<SpendingSearch> }) {
  return <SpendingScreen {...props} view="transactions" />
}
