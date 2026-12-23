import { PageSkeleton } from '@/components/PageSkeleton'

/** Shown while a route's server data loads; every route shares this shape. */
export default function Loading() {
  return <PageSkeleton />
}
