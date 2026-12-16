import { useId, type ReactNode } from 'react'
import Link from 'next/link'

// The tab bar is the page-level switch, so it reads above the filters under
// it: panel-size semibold labels, a 3px indicator, readable unselected labels.
// The bar scrolls sideways, which clips anything drawn outside it, so the
// keyboard focus ring is inset instead of the global outer ring.
const ITEM_BASE = 'inline-flex min-h-11 shrink-0 items-center whitespace-nowrap border-b-[3px] px-4 text-role-panel font-semibold focus-visible:shadow-[inset_0_0_0_2px_var(--focus-ring-color)]'
const ITEM_ACTIVE = 'border-info text-ink'
const ITEM_INACTIVE = 'border-transparent text-ink-2 hover:text-ink'

/**
 * URL-driven underline tabs: links in a labelled nav, the current one marked
 * aria-current="page". Server component; hrefs are precomputed strings.
 * `scroll` defaults to true (a tab switch scrolls to the top).
 *
 * An item's optional `description` says what the tab holds; the current
 * item's shows as one line under the bar, tied to that tab with
 * aria-describedby. Narrow screens scroll the bar sideways instead of
 * wrapping it, with an edge shadow where more tabs lie beyond.
 */
export function Tabs<K extends string>({
  label,
  items,
  current,
  scroll = true,
}: {
  label: string
  items: { key: K; href: string; label: ReactNode; description?: ReactNode }[]
  current: K
  scroll?: boolean
}) {
  const description = items.find((item) => item.key === current)?.description
  const descriptionId = useId()
  const describedBy = description != null ? descriptionId : undefined
  return (
    <div className="mb-6">
      <nav aria-label={label} className="tab-scroll-hint flex gap-1 overflow-x-auto overflow-y-hidden border-b border-line-subtle">
        {items.map((item) => (
          <Link
            key={item.key}
            href={item.href}
            scroll={scroll}
            aria-current={item.key === current ? 'page' : undefined}
            aria-describedby={item.key === current ? describedBy : undefined}
            className={`${ITEM_BASE} ${item.key === current ? ITEM_ACTIVE : ITEM_INACTIVE}`}
          >
            {item.label}
          </Link>
        ))}
      </nav>
      {description != null && <p id={descriptionId} className="mt-2 text-role-ui text-ink-2">{description}</p>}
    </div>
  )
}
