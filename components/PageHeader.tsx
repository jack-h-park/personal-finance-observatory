import Link from 'next/link'
import type { ReactNode } from 'react'
import { AutoRefresh } from '@/components/AutoRefresh'
import { Badge } from '@/components/controls'
import { PageHeader as StudioPageHeader } from '@/components/studio-ui/console'
import type { HeaderStatus } from '@/lib/header-status'
import type { Language } from '@/lib/i18n'
import { routeLabel, routeName, routePage, routeSection, type RouteHref } from '@/lib/page-names'
import { severityTone } from '@/lib/tone'
import { getUiCopy } from '@/lib/ui-copy'

/**
 * The page's one-line verdict. When it reports a problem, `href` points at the
 * card that lists it (`#<card id>`), so the pill is the way in, not only a sign.
 */
export type PageHeaderStatus = HeaderStatus

/**
 * What sits on the line above the title. A page in the sidebar (an item or one
 * of its tabs) names its own `route`, and the line shows that route's sidebar
 * section. A page that hangs off another route names that `parent`, and the
 * line becomes a breadcrumb back to it. Exactly one of the two: they occupy the
 * same line, and there is no free-form overline, so the line above every title
 * is read from the sidebar and cannot say something the sidebar does not.
 */
type HeaderTrail =
  | {
      /** The page's own sidebar route. Renders its section ("Taxes") as the eyebrow. */
      route: RouteHref
      parent?: never
      /** The section label is the sidebar's, so it needs the language the page was rendered in. */
      language: Language
    }
  | {
      route?: never
      /**
       * The sidebar route this page hangs off. Renders `Section › Page`, the
       * page being a link; when the parent is a non-default tab, `Section ›
       * Page › Tab`, the page linking to its default tab and the tab to itself.
       * This replaces the "Back to ..." link that used to sit beside the heading.
       */
      parent: RouteHref
      /** The labels are the sidebar's, so they need the language the page was rendered in. */
      language: Language
    }

export function PageHeader({
  title,
  subtitle,
  emphasis,
  status,
  actions,
  autoRefresh = true,
  ...trail
}: HeaderTrail & {
  title: string
  subtitle?: ReactNode
  /** A trailing substring of `title` to highlight with the brand gradient.
   *  e.g. title="Pipeline Overview" emphasis="Overview". */
  emphasis?: string
  status?: PageHeaderStatus
  /** Buttons and cross-page links. They follow the status, and the clock follows them. */
  actions?: ReactNode
  /** Off on pages with a form to fill in, where a refresh every 30 seconds would reload it mid-entry. */
  autoRefresh?: boolean
}) {
  const showEmph = Boolean(emphasis && title.endsWith(emphasis))
  // tests/page-headings.test.ts is the primary net: it checks every copy-driven
  // heading and the helpers in lib/page-headings.ts. This is the backstop for a
  // title built from data the test never sees. Outside production a dead
  // emphasis fails loudly; in production the heading still renders, without
  // the gradient, rather than taking the page down.
  if (emphasis && !showEmph && process.env.NODE_ENV !== 'production') {
    throw new Error(
      `PageHeader: emphasis "${emphasis}" is not a trailing substring of title "${title}", so the gradient would never render`
    )
  }
  const head = showEmph && emphasis ? title.slice(0, title.length - emphasis.length) : title

  return (
    <StudioPageHeader
      className={showEmph ? undefined : 'ai-page-header'}
      title={showEmph ? <>{head}<span className="t-emph-gradient">{emphasis}</span></> : head}
      subtitle={subtitle}
      trail={trail.parent ? (
        <Breadcrumb parent={trail.parent} language={trail.language} />
      ) : trail.route ? (
        <div className="t-eyebrow mb-1">{routeSection(trail.route, trail.language)}</div>
      ) : null}
      actions={status || actions || autoRefresh ? (
        <>
          {status ? <StatusPill {...status} /> : null}
          {actions ? <div className="flex items-center whitespace-nowrap">{actions}</div> : null}
          {autoRefresh ? <div className="flex items-center whitespace-nowrap"><AutoRefresh seconds={30} /></div> : null}
        </>
      ) : undefined}
    />
  )
}

const CRUMB_LINK = 'inline-flex min-h-6 items-center whitespace-nowrap rounded-sm text-info hover:underline'

/**
 * `Section › Page`, or `Section › Page › Tab` when the parent is a non-default
 * tab. The page is named and linked by its sidebar item (its default tab), the
 * tab by its short tab label, since the page name already precedes it.
 */
function Breadcrumb({ parent, language }: { parent: RouteHref; language: Language }) {
  const page = routePage(parent)
  return (
    <nav aria-label={getUiCopy(language).common.breadcrumb} className="t-eyebrow mb-1 flex flex-wrap items-center gap-x-1.5">
      <span className="whitespace-nowrap">{routeSection(parent, language)}</span>
      <span aria-hidden="true">›</span>
      <Link href={page} className={CRUMB_LINK}>
        {routeName(page, language)}
      </Link>
      {page !== parent ? (
        <>
          <span aria-hidden="true">›</span>
          <Link href={parent} className={CRUMB_LINK}>
            {routeLabel(parent, language)}
          </Link>
        </>
      ) : null}
    </nav>
  )
}

function StatusPill({ severity, label, href }: PageHeaderStatus) {
  const badge = <Badge tone={severityTone(severity)}>{label}</Badge>
  if (!href) return badge
  // The ring every linked badge in the app already uses; inline-flex so the
  // pill does not move. min-h-6 keeps the target at 24px (WCAG 2.2 SC 2.5.8)
  // when the badge itself renders a pixel shorter.
  return (
    <Link href={href} className="inline-flex min-h-6 items-center rounded-sm">
      {badge}
    </Link>
  )
}
