import { clsx } from 'clsx'
import { Children, Fragment, createElement, isValidElement, type ComponentProps, type MouseEventHandler, type ReactNode } from 'react'
import { HelpPopover } from '@/components/HelpPopover'
import { IssueCountLabel } from '@/components/LanguageProvider'
import { severityTone, type IssueSeverity, type Tone } from '@/lib/tone'
import { Badge } from './controls'
import { NoticeLine } from './FormNotice'
import { Label } from './metric'
import { BLOCK_SPACING } from './spacing'

type CardBaseProps = {
  children: ReactNode
  /** Anchor for a link to this card, such as a header status pill's `href`. */
  id?: string
  className?: string
  /** Distance from the next block (`below`) or the previous one (`above`): the
   *  same values as `CardRow`. Not a margin in `className` (G29). */
  spacing?: keyof typeof BLOCK_SPACING
  info?: ReactNode
  action?: ReactNode
  /** Make the body a flex column that fills the card's height. Pair with a height
   *  on `className` (e.g. `xl:h-[42rem]`) so a `flex-1` child list scrolls to fill
   *  it — lets two side-by-side cards stay exactly equal-height regardless of content. */
  fill?: boolean
  /** Brand gradient accent bar across the card's top edge. It marks the page's
   *  lead figure: at most one bare `accent` per page, never bound to a condition
   *  (G8). A card that lists problems says so with `issues` instead. */
  accent?: boolean
}

/**
 * How many problems a card lists, and how bad they are. `capped` marks a count
 * that is a lower bound because the list stopped at a cap; the badge reads `100+`.
 */
export type CardIssues = { count: number; severity?: IssueSeverity; capped?: boolean }

/**
 * A card that reports `issues` must have a `title`: the count badge renders
 * only in the header, beside the title it qualifies.
 */
export type CardProps = CardBaseProps &
  ({ title?: ReactNode; issues?: undefined } | { title: ReactNode; issues: CardIssues })

export function Card({ children, id, className, spacing = 'none', title, info, action, fill, accent, issues }: CardProps) {
  const badge =
    issues && issues.count > 0 ? (
      <Badge tone={severityTone(issues.severity ?? 'attention')}>
        <IssueCountLabel count={issues.count} capped={issues.capped} />
      </Badge>
    ) : null
  // One box for the action, so a fragment of links stays one header item
  // instead of becoming one item per link spread by justify-between.
  const actionBox = action ? <div className="flex flex-wrap items-center justify-end gap-1">{action}</div> : null
  return (
    <section
      id={id}
      // The page-shape card budget counts this marker (scripts/page-shape.mjs CARD_SELECTOR).
      data-card=""
      className={clsx(
        BLOCK_SPACING[spacing],
        'relative rounded-md border border-line bg-card',
        fill && 'flex flex-col',
        // A link lands below the phone's sticky top bar, as other anchors do.
        id && 'scroll-mt-24',
        className
      )}
      style={{ borderRadius: 'var(--radius-md)' }}
    >
      {accent && (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-[3px]"
          style={{ background: 'var(--accent-info)', borderRadius: 'var(--radius-md) var(--radius-md) 0 0' }}
        />
      )}
      {(title || action || badge) && (
        // Wraps instead of squeezing: when the title and the action do not fit on one
        // line (a phone with the 1M…All range chips), the action moves below the title.
        // Without the wrap, the title shrank to its min-content width, which for Hangul
        // is one character per line.
        <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-line-subtle px-4 py-2.5">
          <div className="flex items-center">
            <h2 className="text-body-lg font-medium tracking-tight text-ink">{title}</h2>
            {info ? <HelpPopover>{info}</HelpPopover> : null}
          </div>
          {badge && actionBox ? (
            <div className="flex flex-wrap items-center justify-end gap-2">
              {badge}
              {actionBox}
            </div>
          ) : (
            badge ?? actionBox
          )}
        </header>
      )}
      <div className={clsx('p-4', fill && 'flex min-h-0 flex-1 flex-col')}>{children}</div>
    </section>
  )
}

const PANEL_PAD = { sm: 'px-3 py-2', md: 'p-3', tall: 'px-3 py-3', lg: 'p-4', row: 'px-3 py-1', responsive: 'p-3 sm:p-4' } as const

const PANEL_FILL = { sunken: 'bg-sunken', faint: 'bg-sunken/60', none: '' } as const

const PANEL_EDGE = { subtle: 'border-line-subtle', default: 'border-line' } as const

const PANEL_TEXT = {
  none: '',
  label: 'text-label',
  caption: 'text-caption',
  'caption-2': 'text-caption text-ink-2',
  'caption-3': 'text-caption text-ink-3',
  'caption-note': 'text-caption leading-relaxed text-ink-3',
  'label-note': 'text-label leading-relaxed text-ink-3',
} as const

const PANEL_LAYOUT = {
  'stack-2': 'space-y-2',
  tall: 'flex min-h-[15rem] flex-col',
  'span-2': 'sm:col-span-2',
  'stack-3': 'space-y-3',
  row: 'flex flex-wrap items-center justify-between gap-2',
} as const

/**
 * The inset panel: a rounded surface box inside a card. Thirty-two pages
 * wrote the same `rounded-md border border-line-subtle bg-surface px-3 py-2`
 * with a handful of padding and text variants; `bordered={false}` is the soft
 * note the same pages used for a muted explanation. A link tile (`as="a"`)
 * also borders in the info colour on hover. `fill="none"` is the outlined box
 * with no tint, `fill="faint"` the lighter tint; `edge="default"` draws the
 * card's edge instead of the subtle one. `label` names a `section` for
 * assistive technology; `live` announces its changes. Both exist only on
 * `as="section"`: an aria-label on a role-less element is prohibited, and a
 * live region is announced by the name of its section, so the props type
 * rejects either one on any other element.
 */
export function Panel({
  as = 'div',
  pad = 'sm',
  text = 'none',
  bordered = true,
  fill = 'sunken',
  edge = 'subtle',
  spacing,
  layout,
  children,
  href,
  target,
  rel,
  action,
  role,
  id,
  label,
  live,
  onClick,
  current,
}: {
  pad?: keyof typeof PANEL_PAD
  text?: keyof typeof PANEL_TEXT
  bordered?: boolean
  fill?: keyof typeof PANEL_FILL
  edge?: keyof typeof PANEL_EDGE
  spacing?: 'mt-3' | 'mt-4' | 'mb-3' | 'mb-4' | 'mb-5'
  layout?: keyof typeof PANEL_LAYOUT
  children: ReactNode
  href?: string
  target?: string
  rel?: string
  /** A server action (or URL) for `as="form"`. */
  action?: ComponentProps<'form'>['action']
  role?: string
  id?: string
  /** For a link tile a client component handles in place, such as a choice that needs no new page. */
  onClick?: MouseEventHandler<HTMLElement>
  /** The chosen tile in a set of link tiles: `aria-current` and an info border. */
  current?: boolean
} & (
  | { as?: 'div' | 'p' | 'form' | 'a' | 'li'; label?: never; live?: never }
  /** `label` is the section's accessible name; `live` announces its changes. */
  | { as: 'section'; label?: string; live?: 'polite' }
)) {
  const className = clsx(
    spacing,
    'rounded-md',
    bordered && clsx('border', PANEL_EDGE[edge]),
    PANEL_FILL[fill],
    PANEL_PAD[pad],
    PANEL_TEXT[text],
    layout && PANEL_LAYOUT[layout],
    as === 'a' && 'hover:border-info',
    current && 'border-info ring-1 ring-info'
  )
  return createElement(
    as,
    { className, href, target, rel, action, role, id, onClick, 'aria-current': current ? 'true' : undefined, 'aria-label': label, 'aria-live': live },
    children
  )
}

/** The strong Callout's fill, border and text: a 10% tone tint, the accent at
 *  30% for the border, and the tone's text colour (neutral: the sunken fill).
 *  It was the Badge's triplet until badges became the kit's. */
export const CALLOUT_STRONG: Record<Tone, string> = {
  neutral: 'bg-sunken text-ink-2 border-line',
  info: 'border-info/30 bg-info/10 text-info-text',
  success: 'border-success/30 bg-success/10 text-success',
  warning: 'border-warning/30 bg-warning/10 text-warning',
  danger: 'border-danger/30 bg-danger/10 text-danger',
}

const CALLOUT_SOFT = {
  neutral: 'border-line bg-card text-ink-2',
  info: 'border-info/30 bg-info/5 text-ink-2',
  success: 'border-success/30 bg-success/5 text-ink-2',
  warning: 'border-warning/30 bg-warning/5 text-ink-2',
  danger: 'border-danger/30 bg-danger/5 text-ink-2',
} as const

const CALLOUT_RULE = {
  neutral: 'border-line',
  info: 'border-info',
  success: 'border-success',
  warning: 'border-warning',
  danger: 'border-danger',
} as const

type CalloutTone = keyof typeof CALLOUT_SOFT

const CALLOUT_LAYOUT = {
  aside: 'shrink-0 lg:max-w-[19rem]',
  page: 'mx-auto max-w-xl shadow-card',
} as const

/**
 * A toned message box. `strong` tints with `CALLOUT_STRONG` and colours the
 * text (a result or an error); `soft` tints lightly and keeps neutral text (a
 * caution inside a card); `rule` is a left rule with no fill. A soft box with
 * no `size` sets no font size, for content that sizes itself. `neutral` is the
 * untinted card surface (a notice, a boundary page). `layout="page"` is a
 * boundary page's centred box (error, not found): wider padding in place of
 * the default pair, never in addition to it.
 *
 * A Callout with `role="status"` or `role="alert"` is a notice, not a content
 * box: it renders `NoticeLine` (components/FormNotice.tsx, the kit's
 * `StatusLine`) in the same tone (the five tone names are the kit's), with
 * `children` as its text and `spacing` as the only class (placement, the
 * one kind of utility a kit class may take). The kit sets the role from the tone, `alert` for
 * danger and `status` for every other tone, so the type pairs them: an alert
 * is danger, and a status is any other tone. `emphasis`, `size` and `relaxed`
 * do not apply to a notice, and it takes no `as` or `label`. A role'd Callout with `emphasis="rule"` or
 * `layout="page"` stays a content box (no site has one).
 */
export function Callout({
  tone,
  emphasis = 'strong',
  size,
  relaxed = false,
  role,
  as = 'div',
  label,
  spacing,
  layout,
  children,
}: {
  emphasis?: 'strong' | 'soft' | 'rule'
  size?: 'caption' | 'label' | 'body'
  relaxed?: boolean
  spacing?: 'mb-3' | 'mb-4' | 'mb-5' | 'mt-3'
  layout?: keyof typeof CALLOUT_LAYOUT
  children: ReactNode
} & (
  | { tone: CalloutTone; role?: 'note' }
  /** The kit announces danger as an alert and every other tone as a status. */
  | { tone: 'danger'; role: 'alert'; as?: never; label?: never }
  | { tone: Exclude<CalloutTone, 'danger'>; role: 'status'; as?: never; label?: never }
) & (
  | { as?: 'div' | 'p'; label?: never }
  /** The accessible name: only an `aside` (a landmark) may carry one. */
  | { as: 'aside'; label?: string }
)) {
  if ((role === 'status' || role === 'alert') && emphasis !== 'rule' && layout !== 'page') {
    return createElement(NoticeLine, { tone, className: spacing }, children)
  }
  const className =
    emphasis === 'rule'
      ? clsx(spacing, 'border-l-2', CALLOUT_RULE[tone], 'px-3 py-1', layout && CALLOUT_LAYOUT[layout])
      : clsx(
          spacing,
          'rounded-md border',
          layout === 'page' ? 'px-5 py-6' : 'px-3 py-2',
          size === 'label' ? 'text-label' : size === 'caption' ? 'text-caption' : size === 'body' ? 'text-body' : null,
          relaxed && 'leading-relaxed',
          emphasis === 'strong' ? CALLOUT_STRONG[tone] : CALLOUT_SOFT[tone],
          layout && CALLOUT_LAYOUT[layout]
        )
  return createElement(as, { 'aria-label': label, className, role }, children)
}

/**
 * The companion card beside a page's hero: stacked fields split by a hairline,
 * and a read-order note pinned to the bottom.
 */
export function HeroAside({
  title,
  info,
  note,
  children,
}: {
  title: ReactNode
  info?: ReactNode
  note: ReactNode
  children: ReactNode
}) {
  const items = Children.toArray(children)
  return (
    <Card title={title} info={info}>
      <div className="flex min-h-[16rem] flex-col justify-between gap-4">
        <div className="space-y-4">
          {items.map((item, index) => (
            <Fragment key={isValidElement(item) && item.key != null ? item.key : index}>
              {index > 0 ? <div className="h-px bg-line-subtle" /> : null}
              {item}
            </Fragment>
          ))}
        </div>
        <Panel bordered={false} text="label-note">
          {note}
        </Panel>
      </div>
    </Card>
  )
}

const HERO_VALUE = 'mt-2 text-hero-sm font-medium leading-none tracking-normal text-ink sm:text-hero'

/**
 * A page's lead figure: the eyebrow, the hero-sized value and an optional
 * hint. `MetricHeroCard` renders one inside its card; a page whose lead figure
 * sits in another layout renders it directly, with any extra block (a
 * coverage line, a note) as `children`.
 */
export function HeroFigure({
  eyebrow,
  value,
  hint,
  children,
}: {
  eyebrow: ReactNode
  value: ReactNode
  hint?: ReactNode
  children?: ReactNode
}) {
  return (
    <div>
      <Label variant="eyebrow">{eyebrow}</Label>
      <div className={HERO_VALUE}>{value}</div>
      {hint ? <div className="mt-2 text-body text-ink-3">{hint}</div> : null}
      {children}
    </div>
  )
}

export function MetricHeroCard({
  id,
  title,
  info,
  eyebrow,
  value,
  hint,
  children,
  className,
}: {
  id?: string
  title: ReactNode
  info?: ReactNode
  eyebrow: ReactNode
  value: ReactNode
  hint?: ReactNode
  children?: ReactNode
  className?: string
}) {
  return (
    <Card id={id} title={title} info={info} accent className={className}>
      <div className="flex min-h-[16rem] flex-col justify-between gap-6">
        <HeroFigure eyebrow={eyebrow} value={value} hint={hint} />
        {children}
      </div>
    </Card>
  )
}

export { EmptyState } from '@/components/studio-ui/console'
