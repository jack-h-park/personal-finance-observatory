import { Tabs } from '@/components/Tabs'
import type { Language } from '@/lib/i18n'
import { navTabs, visibleTabs, type NavOptions, type NavSection } from '@/lib/nav'
import { navGates } from '@/lib/nav-gates'
import type { RouteHref } from '@/lib/page-names'
import { getPageCopy } from '@/lib/ui-copy'

/**
 * The tab row between a page's sibling views, read from the page's sidebar
 * entry in the nav model so the sidebar and the tabs cannot disagree. The
 * sidebar never shows them. `current` is the href of the tab being shown,
 * matched exactly. Tabs are gated like sidebar links (`options`, read from the
 * server when left out). Renders nothing when fewer than two tabs are visible:
 * a row with one tab is not a choice.
 */
export function PageTabs({
  page,
  current,
  language,
  sections,
  options,
}: {
  page: RouteHref
  current: RouteHref
  language: Language
  sections?: readonly NavSection[]
  options?: NavOptions
}) {
  const found = navTabs(sections ?? getPageCopy('sidebar', language).sections, page)
  if (found === null) return null
  const tabs = visibleTabs(found.tabs, options ?? navGates())
  if (tabs.length < 2) return null
  return <Tabs label={found.label} items={tabs.map((tab) => ({ key: tab.href, href: tab.href, label: tab.label }))} current={current} />
}
