import type { RouteHref } from '@/lib/page-names'

/**
 * The sidebar's navigation model: the shape of its copy, the flattened item
 * list every reader of it walks, and which item a path lights.
 */

/**
 * A tab of a page: a sibling view with its own route, reached from that page's
 * tab row, never from the sidebar. The first tab of a page is the page's own
 * href. A tab carries the same gates a sidebar link does.
 */
export type NavTab = { href: RouteHref; label: string; supplementary?: true; localPilot?: true }

/** A sidebar link. `tabs` lists the page's sibling views, the page's own href first. */
export type NavLink = { href: RouteHref; label: string; supplementary?: true; localPilot?: true; tabs?: readonly NavTab[] }

/** A collapsible run of links inside a section. Its items carry no supplementary gate. */
export type NavGroup = { group: string; collapsible: true; items: { href: RouteHref; label: string }[] }

export type NavEntry = NavLink | NavGroup

/** A sidebar section. A `pinned` section is drawn last, under a divider, without its label. */
export type NavSection = { label: string; items: NavEntry[]; pinned?: true }

/**
 * Types the sidebar copy's sections as the model rather than as the union of
 * their literals, so readers can narrow an entry with `'group' in entry`.
 */
export function navSections(sections: NavSection[]): NavSection[] {
  return sections
}

export type NavItem = { href: RouteHref; label: string; section: string; group?: string }

/** The reader's gates: supplementary data present, and the local spending pilot on. */
export type NavOptions = { supplementary: boolean; localPilot?: boolean }

/** Whether a sidebar link or a tab shows, given the reader's gates. */
export function showNavLink(link: NavLink | NavTab, options: NavOptions) {
  return (options.supplementary || !link.supplementary) && (options.localPilot || !link.localPilot)
}

/**
 * Every link in the sidebar, in order, with the top-level section it sits in.
 * A link inside a group reports the section, not the group: the eyebrow above a
 * heading always names the section. `supplementary: false` drops the links
 * that only make sense when the database holds supplementary data.
 */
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

/** The tabs of a page the reader can see, gated like the sidebar's links. */
export function visibleTabs(tabs: readonly NavTab[], options: NavOptions): NavTab[] {
  return tabs.filter((tab) => showNavLink(tab, options))
}

/**
 * One route the nav names: a sidebar item or one of its tabs, with the item it
 * belongs to. `tabLabel` is the tab's own label (for an item with tabs, its
 * first tab's), or null for an item without tabs. `isDefault` is true for the
 * item's own href, which is also its first tab. Ungated.
 */
export type NavRoute = {
  href: RouteHref
  item: RouteHref
  itemLabel: string
  tabLabel: string | null
  section: string
  isDefault: boolean
}

/** Every route the nav names, in sidebar order: each item, then its non-default tabs. */
export function navRoutes(sections: readonly NavSection[]): NavRoute[] {
  const routes: NavRoute[] = []
  for (const section of sections) {
    for (const entry of section.items) {
      if ('group' in entry) {
        for (const item of entry.items) {
          routes.push({ href: item.href, item: item.href, itemLabel: item.label, tabLabel: null, section: section.label, isDefault: true })
        }
        continue
      }
      const tabs = entry.tabs ?? []
      routes.push({ href: entry.href, item: entry.href, itemLabel: entry.label, tabLabel: tabs[0]?.label ?? null, section: section.label, isDefault: true })
      for (const tab of tabs.slice(1)) {
        routes.push({ href: tab.href, item: entry.href, itemLabel: entry.label, tabLabel: tab.label, section: section.label, isDefault: false })
      }
    }
  }
  return routes
}

/**
 * Nested routes whose sidebar parent is not a path prefix: a position page
 * belongs to Holdings, a filed tax record to the By-payment-date tab of Tax
 * Records.
 */
export const ACTIVE_ALIASES = { '/positions': '/holdings', '/taxes/records': '/taxes/history' } as const

function prefixes(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(href + '/')
}

/**
 * The longest of `hrefs` that prefixes a path at a segment boundary, after
 * rewriting an aliased prefix. The root matches only itself, so it never
 * shadows a route the list does not hold.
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

/**
 * The sidebar item a path lights: the longest item or tab href that prefixes it
 * (after ACTIVE_ALIASES), mapped back to the item that owns it. Candidates are
 * the items the reader can see plus all of their tabs, so `/realized/cross-border`
 * lights Tax Lots, and a longer item href beats a shorter one's tab.
 */
export function activeItem(pathname: string, sections: readonly NavSection[], options: NavOptions): RouteHref | null {
  const owner = new Map<string, RouteHref>()
  for (const section of sections) {
    for (const entry of section.items) {
      if ('group' in entry) {
        for (const item of entry.items) owner.set(item.href, item.href)
      } else if (showNavLink(entry, options)) {
        owner.set(entry.href, entry.href)
        for (const tab of entry.tabs ?? []) owner.set(tab.href, entry.href)
      }
    }
  }
  const hit = activeHref(pathname, [...owner.keys()])
  return hit === null ? null : (owner.get(hit) ?? null)
}
