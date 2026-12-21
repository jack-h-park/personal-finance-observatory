import { SpendingScreen, type SpendingSearch } from './view'
import { routeMetadata } from '@/lib/page-names'
export const dynamic = 'force-dynamic'
export const generateMetadata = routeMetadata('/spending')
export default function SpendingPage(props: { searchParams: Promise<SpendingSearch> }) {
  return <SpendingScreen {...props} view="summary" />
}
