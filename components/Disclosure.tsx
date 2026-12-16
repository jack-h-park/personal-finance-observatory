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
 */
export type DisclosureVariant = 'plain' | 'boxed' | 'link' | 'card'

const DISCLOSURE_BOX = {
  plain: '',
  boxed: 'rounded-md border border-line-subtle p-3',
  link: '',
  card: 'rounded-md border border-line bg-card',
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
  weight = variant === 'plain' ? 'regular' : 'medium',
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
  /** Defaults to medium for boxed, link and card, regular for plain. */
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
          'min-h-6 cursor-pointer',
          variant === 'card' && 'px-4 py-2.5',
          size && SUMMARY_SIZE[size],
          weight === 'medium' && 'font-medium',
          'leading-6',
          variant === 'link' ? 'text-info' : tone && SUMMARY_TONE[tone]
        )}
      >
        {summary}
      </summary>
      {children}
    </details>
  )
}
