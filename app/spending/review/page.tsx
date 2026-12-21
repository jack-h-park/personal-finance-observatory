import { SpendingScreen, type SpendingSearch } from '../view'
import { routeMetadata } from '@/lib/page-names'
export const dynamic = 'force-dynamic'
export const generateMetadata = routeMetadata('/spending/review')
export default function SpendingReviewPage(props: { searchParams: Promise<SpendingSearch> }) {
  return <SpendingScreen {...props} view="review" />
}
