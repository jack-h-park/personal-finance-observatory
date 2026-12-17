import Link from 'next/link'
import { clsx } from 'clsx'
import { activeItem, showNavLink, type NavSection } from '@/lib/nav'

/**
 * The sidebar's link list. Hook-free so it renders without a router: the
 * pathname comes in as a prop.
 *
 * - One item is active: the one `activeItem` picks for the pathname. A tab
 *   route lights the item that owns it.
 * - Supplementary items show only when the database holds supplementary data.
 * - A pinned section (Settings) is drawn last, at the bottom of the nav, under
 *   a divider and without its label: its one item already says what it is.
 *   It stays inside the one nav landmark.
 */
export function SidebarNav({
  sections,
  pathname,
  showAllAssets,
  showSpendingPilot,
  label,
}: {
  sections: readonly NavSection[]
  pathname: string
  showAllAssets: boolean
  showSpendingPilot?: boolean
  label: string
}) {
  const options = { supplementary: showAllAssets, localPilot: showSpendingPilot }
  const active = activeItem(pathname, sections, options)

  const link = (item: { href: string; label: string }) => {
    const current = item.href === active
    return (
      <li key={item.href}>
        <Link
          href={item.href}
          aria-current={current ? 'page' : undefined}
          className={clsx(
            'relative block min-h-10 rounded-sm py-2 pl-3 pr-2 text-body transition-colors lg:min-h-0 lg:py-1.5',
            current ? 'bg-selected font-medium outline outline-1 -outline-offset-1 outline-line-selected forced-colors:focus-visible:outline-2 forced-colors:focus-visible:outline-offset-2' : 'text-ink-2 hover:bg-hover hover:text-ink'
          )}
        >
          {current ? (
            <span
              aria-hidden
              className="absolute bottom-1 left-0 top-1 w-[2.5px] rounded-pill"
              style={{ backgroundImage: 'var(--gradient-mini)' }}
            />
          ) : null}
          <span className={current ? 'font-medium text-ink' : undefined}>{item.label}</span>
        </Link>
      </li>
    )
  }

  const list = (section: NavSection, className: string) => (
    <ul className={className}>
      {section.items.map((entry) => (showNavLink(entry, options) ? link(entry) : null))}
    </ul>
  )

  return (
    <nav className="mt-5 flex flex-1 flex-col gap-4" aria-label={label}>
      {sections.filter((section) => !section.pinned).map((section) => (
        <div key={section.label}>
          <div className="px-2 text-label font-medium text-ink-3">{section.label}</div>
          {list(section, 'mt-1.5 flex flex-col gap-0.5')}
        </div>
      ))}
      {sections.filter((section) => section.pinned).map((section) => (
        <div key={section.label} className="mt-auto border-t border-line-subtle pt-3">
          {list(section, 'flex flex-col gap-0.5')}
        </div>
      ))}
    </nav>
  )
}
