import { clsx } from 'clsx'
import type { ReactNode } from 'react'

/**
 * A section that opens on demand: one `<details>` with its `<summary>`.
 *
 * There were 33 raw disclosures, each styling its own summary, and the 24px
 * press area for the toggle survived only where someone remembered it. This
 * owns that recipe: `min-h-6` holds the target and `leading-6` centres one line
 * of text in it. The summary is never `flex`, which drops the disclosure
 * triangle in Chromium (`Disclosure summary has a 24px target`).
 *
 * Prop names follow the kit's `Disclosure` (`summary`, `defaultOpen`). The
 * `card` variant is the collapsible card the daily briefing and the tax pages
 * draw. Children render as-is after the summary, with no wrapper: the caller
 * owns the body's spacing. Hook-free, so it renders in a server component.
 *
 * The `row` variant is the one exception to the never-flex rule: a list row
 * whose whole width is a 44px press target. Its summary is `flex`, hides the
 * native marker and draws its own chevron at the end, turned when the row
 * opens. The summary node fills the space before the chevron, laid out as the
 * caller passes it (one side or two). Focus is the kit's `:focus-visible` ring
 * on `summary`, so the variant sets no ring or outline of its own.
 */
export type DisclosureVariant = 'plain' | 'boxed' | 'link' | 'card' | 'row'

const DISCLOSURE_BOX = {
  plain: '',
  boxed: 'rounded-md border border-line-subtle p-3',
  link: '',
  card: 'rounded-md border border-line bg-card',
  row: '',
} as const

const DISCLOSURE_TEXT = {
  none: '',
  'label-2': 'text-label text-ink-2',
  'label-3': 'text-label text-ink-3',
  caption: 'text-caption',
  'caption-3': 'text-caption text-ink-3',
} as const

const DISCLOSURE_SPACING = {
  'mt-1': 'mt-1',
  'mt-2': 'mt-2',
  'mt-3': 'mt-3',
  'mt-4': 'mt-4',
  'mb-3': 'mb-3',
  'mb-5': 'mb-5',
  inset: 'mx-4 mb-3',
} as const

const SUMMARY_SIZE = {
  body: 'text-body',
  caption: 'text-caption',
  label: 'text-label',
  micro: 'text-micro',
} as const

const SUMMARY_TONE = {
  ink: 'text-ink',
  'ink-2': 'text-ink-2',
} as const

export function Disclosure({
  summary,
  children,
  variant = 'plain',
  size,
  tone,
  weight = variant === 'plain' || variant === 'row' ? 'regular' : 'medium',
  text = 'none',
  spacing,
  defaultOpen,
  id,
}: {
  summary: ReactNode
  /** Rendered as-is after the summary: no wrapper, the caller owns body spacing. */
  children: ReactNode
  variant?: DisclosureVariant
  /** Summary text size; omitted inherits. */
  size?: keyof typeof SUMMARY_SIZE
  /** Summary ink; ignored by `link`, which is always info. Omitted inherits. */
  tone?: keyof typeof SUMMARY_TONE
  /** Defaults to medium for boxed, link and card, regular for plain and row. */
  weight?: 'regular' | 'medium'
  /** Body text on the `<details>`. */
  text?: keyof typeof DISCLOSURE_TEXT
  spacing?: keyof typeof DISCLOSURE_SPACING
  /** Sets the initial open attribute. */
  defaultOpen?: boolean
  /** Anchor target. */
  id?: string
}) {
  return (
    <details
      className={clsx(spacing && DISCLOSURE_SPACING[spacing], DISCLOSURE_BOX[variant], DISCLOSURE_TEXT[text]) || undefined}
      open={defaultOpen || undefined}
      id={id}
    >
      <summary
        className={clsx(
          variant === 'row'
            ? 'flex min-h-11 cursor-pointer list-none items-center gap-2 py-2 [&::-webkit-details-marker]:hidden'
            : 'min-h-6 cursor-pointer',
          variant === 'card' && 'px-4 py-2.5',
          size && SUMMARY_SIZE[size],
          weight === 'medium' && 'font-medium',
          variant !== 'row' && 'leading-6',
          variant === 'link' ? 'text-info' : tone && SUMMARY_TONE[tone]
        )}
      >
        {variant === 'row' ? (
          <>
            <span className="min-w-0 flex-1">{summary}</span>
            {/* Scoped to this row's own details, so a nested disclosure that opens does not turn it. */}
            <span aria-hidden className="shrink-0 text-ink-3 transition-transform motion-reduce:transition-none [details[open]>summary>&]:rotate-90">
              ›
            </span>
          </>
        ) : (
          summary
        )}
      </summary>
      {children}
    </details>
  )
}
