import { clsx } from 'clsx'
import type { ReactNode } from 'react'
import { Disclosure as KitDisclosure } from '@/components/studio-ui/ui'

/**
 * A section that opens on demand: the kit's `Disclosure`, one `<details>` with
 * its `<summary>`.
 *
 * The kit draws the summary: a flex row with its chevron at the start, turned
 * when the section opens, a 44px target in the default and boxed variants and
 * 24px in the inline one, and the focus ring. This wrapper maps the app's
 * variants onto the kit's (`row` → default, `boxed` and `card` → boxed,
 * `plain` and `link` → inline) and keeps the app's summary type.
 *
 * The summary type sits on a `<span>` the wrapper puts around `summary`: size,
 * tone, weight and the `link` variant's info ink. The kit sets the summary's
 * own font and ink, so a summary no longer inherits them from the `<details>`;
 * when `size` or `tone` is omitted, the span takes the size and ink of `text`
 * instead, as the summary did before. The span fills the row, so a summary node
 * laid out on two sides keeps its layout.
 *
 * `text` and `spacing` go on the kit's `className`: body text and placement
 * only, the one kind of utility a kit class may take. Padding, border, fill and summary height are the kit's.
 * Children render as-is after the summary, with no wrapper: the caller owns the
 * body's spacing. Hook-free, so it renders in a server component.
 */
export type DisclosureVariant = 'plain' | 'boxed' | 'link' | 'card' | 'row'

const KIT_VARIANT = {
  plain: 'inline',
  boxed: 'boxed',
  link: 'inline',
  card: 'boxed',
  row: 'default',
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
  'ink-3': 'text-ink-3',
  danger: 'text-danger',
} as const

/** The summary size and ink each `text` value gave the summary when it inherited them. */
const TEXT_SUMMARY: Record<keyof typeof DISCLOSURE_TEXT, { size?: keyof typeof SUMMARY_SIZE; tone?: keyof typeof SUMMARY_TONE }> = {
  none: {},
  'label-2': { size: 'label', tone: 'ink-2' },
  'label-3': { size: 'label', tone: 'ink-3' },
  caption: { size: 'caption' },
  'caption-3': { size: 'caption', tone: 'ink-3' },
}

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
  /** Summary text size; omitted takes the size of `text`, else the kit's. */
  size?: keyof typeof SUMMARY_SIZE
  /**
   * Summary ink; ignored by `link`, which is always info. Omitted takes the ink
   * of `text`, else the kit's primary ink: the kit summary does not inherit its
   * parent's ink, so a summary in a muted or toned parent names that ink here.
   */
  tone?: keyof typeof SUMMARY_TONE
  /** Defaults to medium for boxed, link and card, regular for plain and row. */
  weight?: 'regular' | 'medium'
  /** Body text on the `<details>`. */
  text?: keyof typeof DISCLOSURE_TEXT
  spacing?: keyof typeof DISCLOSURE_SPACING
  /** Sets the initial open attribute. */
  defaultOpen?: boolean
  /** Anchor target, on the `<details>`. */
  id?: string
}) {
  const fallback = TEXT_SUMMARY[text]
  const summarySize = size ?? fallback.size
  const summaryTone = tone ?? fallback.tone
  return (
    <KitDisclosure
      variant={KIT_VARIANT[variant]}
      id={id}
      defaultOpen={defaultOpen || undefined}
      className={clsx(spacing && DISCLOSURE_SPACING[spacing], DISCLOSURE_TEXT[text]) || undefined}
      summary={
        <span
          className={clsx(
            'min-w-0 flex-1',
            summarySize && SUMMARY_SIZE[summarySize],
            weight === 'medium' ? 'font-medium' : 'font-normal',
            variant === 'link' ? 'text-info' : summaryTone && SUMMARY_TONE[summaryTone]
          )}
        >
          {summary}
        </span>
      }
    >
      {children}
    </KitDisclosure>
  )
}
