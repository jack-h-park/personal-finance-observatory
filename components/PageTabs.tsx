import { Tabs } from '@/components/Tabs'
import type { Language } from '@/lib/i18n'
import { navTabs, type NavSection } from '@/lib/nav'
import type { RouteHref } from '@/lib/page-names'
import { getPageCopy } from '@/lib/ui-copy'

/**
 * The tab row between a page's sibling views, read from the page's sidebar
 * entry in the nav model so the sidebar and the tabs cannot disagree. The
 * sidebar never shows them. `current` is the href of the tab being shown,
 * matched exactly. Renders nothing when the page has no tabs.
 */
export function PageTabs({
  page,
  current,
  language,
  sections,
}: {
  page: RouteHref
  current: string
  language: Language
  sections?: readonly NavSection[]
}) {
  const found = navTabs(sections ?? getPageCopy('sidebar', language).sections, page)
  if (found === null || found.tabs.length === 0) return null
  return <Tabs label={found.label} items={found.tabs.map((tab) => ({ key: tab.href, href: tab.href, label: tab.label }))} current={current} />
}
