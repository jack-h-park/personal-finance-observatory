import type { RouteHref } from '@/lib/page-names'

/**
 * The sidebar's navigation model: the shape of its copy, the flattened item
 * list every reader of it walks, and which item a path lights.
 */

/** A tab of a page: a sibling view reached from that page's header, not from the sidebar. */
export type NavTab = { href: string; label: string }

/** A sidebar link. `tabs` lists the page's sibling views; an href may carry a query (`/taxes?tab=history`). */
export type NavLink = { href: RouteHref; label: string; supplementary?: true; localPilot?: true; tabs?: readonly NavTab[] }

/** A collapsible run of links inside a section. Its items carry no supplementary gate. */
export type NavGroup = { group: string; collapsible: true; items: { href: RouteHref; label: string }[] }

export type NavEntry = NavLink | NavGroup

export type NavSection = { label: string; items: NavEntry[] }

/**
 * Types the sidebar copy's sections as the model rather than as the union of
 * their literals, so readers can narrow an entry with `'group' in entry`.
 */
export function navSections(sections: NavSection[]): NavSection[] {
  return sections
}

export type NavItem = { href: RouteHref; label: string; section: string; group?: string }

/**
 * Every link in the sidebar, in order, with the top-level section it sits in.
 * A link inside a group reports the section, not the group: the eyebrow above a
 * heading always names the section. `supplementary: false` drops the links
 * that only make sense when the database holds supplementary data.
 */
type NavOptions = { supplementary: boolean; localPilot?: boolean }

export function showNavLink(link: NavLink, options: NavOptions) {
  return (options.supplementary || !link.supplementary) && (options.localPilot || !link.localPilot)
}

export function navItems(sections: readonly NavSection[], opts: NavOptions): NavItem[] {
  const items: NavItem[] = []
  for (const section of sections) {
    for (const entry of section.items) {
      if ('group' in entry) {
        for (const item of entry.items) items.push({ href: item.href, label: item.label, section: section.label, group: entry.group })
      } else if (showNavLink(entry, opts)) {
        items.push({ href: entry.href, label: entry.label, section: section.label })
      }
    }
  }
  return items
}

/** The page's name and tabs, or null when the page has none. Reads NavLinks only; group items carry no tabs. */
export function navTabs(sections: readonly NavSection[], page: RouteHref): { label: string; tabs: readonly NavTab[] } | null {
  for (const section of sections) {
    for (const entry of section.items) {
      if (!('group' in entry) && entry.href === page && entry.tabs) return { label: entry.label, tabs: entry.tabs }
    }
  }
  return null
}

/**
 * Nested routes whose sidebar parent is not a path prefix: a position page
 * belongs to Holdings, a filed tax record to Tax History.
 */
export const ACTIVE_ALIASES = { '/positions': '/holdings', '/taxes/records': '/taxes/history' } as const

function prefixes(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(href + '/')
}

/**
 * The one sidebar item a path lights: the longest href that prefixes it at a
 * segment boundary, after rewriting an aliased prefix. The root matches only
 * itself, so it never shadows a route the sidebar does not list.
 */
export function activeHref(pathname: string, hrefs: readonly string[]): string | null {
  let path = pathname
  for (const [from, to] of Object.entries(ACTIVE_ALIASES)) {
    if (prefixes(path, from)) {
      path = to + path.slice(from.length)
      break
    }
  }
  let best: string | null = null
  for (const href of hrefs) {
    const matches = href === '/' ? path === '/' : prefixes(path, href)
    if (matches && (best === null || href.length > best.length)) best = href
  }
  return best
}
