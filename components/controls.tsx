import { clsx } from 'clsx'
import Link from 'next/link'
import { useId } from 'react'
import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react'
import {
  Badge as KitBadge,
  Button as KitButton,
  IconButton as KitIconButton,
  SegmentedControl as KitSegmentedControl,
} from '@/components/studio-ui/ui'
import type { Tone } from '@/lib/tone'

const TEXT_LINK_SIZE = { caption: 'text-caption', label: 'text-label', body: 'text-body', inherit: '' } as const

const TEXT_LINK_LAYOUT = 'inline-flex min-h-6 items-center'

/**
 * The 24px target of a cell or quiet link, laid out the way its caller needs.
 * `inline` is the action link's layout; `block` and `flex` are for a link that
 * stacks or lines up its own children, so the caller never adds a second
 * display utility next to this one. `rounded-sm` rounds the focus ring.
 */
const TEXT_LINK_TARGET_LAYOUT = { inline: TEXT_LINK_LAYOUT, block: 'block min-h-6', flex: 'flex min-h-6' } as const
const TEXT_LINK_TARGET_SHAPE = 'rounded-sm'

const LINK_INK = { info: 'text-info', danger: 'text-danger' } as const

/**
 * Medium-weight link text in one ink: underlined on hover, or always for the
 * current item of a list. Every medium link look is built from this, so the
 * weight and underline rule live in one place.
 */
function linkText(ink: keyof typeof LINK_INK, underline: 'hover:underline' | 'underline' = 'hover:underline') {
  return `font-medium ${LINK_INK[ink]} ${underline}`
}

const TEXT_LINK_ACTION_TEXT = linkText('info')

/** The action link's look without its size, for a `Button` that should read as one. */
export const TEXT_LINK_ACTION = `${TEXT_LINK_LAYOUT} ${TEXT_LINK_ACTION_TEXT}`

/** The look of a current item in a quiet or cell link list. */
const TEXT_LINK_CURRENT = linkText('info', 'underline')

export type TextLinkVariant = 'action' | 'underlined' | 'inline' | 'cell' | 'quiet'

/**
 * The app's text links, one component for every look.
 *
 *   action      the "Open reconciliation" / "Back to holdings" link beside a
 *               card or page heading (the default)
 *   underlined  a standalone link in body ink, underlined
 *   inline      a link inside a sentence or a table cell's text: info blue,
 *               underlined
 *   cell        a link that names a table row: info blue, medium weight
 *   quiet       a link that underlines only on hover, in inherited ink
 *
 * Twenty copies of the action class string lived across thirteen files. min-h-6
 * is the point of collecting them: at 375px every one of these measured about
 * 20px tall, under the 24 that WCAG 2.2 asks of a standalone target. They are
 * not inline links inside a sentence, so the exception for those does not
 * apply: they are controls sitting on their own in a header. `cell` and
 * `quiet` links stand alone in a table cell or a list row, so they take the
 * same 24px target, with rounded corners for the focus ring; `layout` says how
 * the link lays out its own children. Only `inline` sits inside a sentence and
 * takes no minimum height.
 *
 * `current` marks the selected item of a quiet or cell link list; `tone` is
 * dropped when it is set, so the element never carries two colours.
 * `className` is placement only, plus alignment for `layout="flex"`.
 */
export function TextLink({
  href,
  children,
  className,
  variant = 'action',
  size,
  mono = false,
  current = false,
  tone,
  layout = 'inline',
  scroll,
  target,
  rel,
  title,
  id,
  'aria-label': ariaLabel,
}: {
  href: string
  children: ReactNode
  className?: string
  /** Default `caption` for `action`, `inherit` for the rest. */
  size?: keyof typeof TEXT_LINK_SIZE
  /** `cell` only: a monospaced code or ticker. */
  mono?: boolean
  /** `quiet` and `cell` only: the current item, with `aria-current`. */
  current?: boolean
  /** `quiet` only, ignored when `current`. */
  tone?: 'ink-3'
  scroll?: boolean
  target?: string
  rel?: string
  title?: string
  id?: string
  'aria-label'?: string
} & (
  | { variant?: Exclude<TextLinkVariant, 'cell' | 'quiet'>; layout?: never }
  /**
   * `layout`: `inline` (default) centres one line of text; `block` stacks
   * children such as a ticker over a name, and keeps a truncated label's
   * ellipsis; `flex` lines children up, with the alignment in `className`.
   * Only cell and quiet links have a 24px target box to lay out, so the
   * type rejects `layout` on any other variant.
   */
  | { variant: 'cell' | 'quiet'; layout?: keyof typeof TEXT_LINK_TARGET_LAYOUT }
)) {
  const sized = TEXT_LINK_SIZE[size ?? (variant === 'action' ? 'caption' : 'inherit')]
  const isCurrent = current && (variant === 'quiet' || variant === 'cell')
  const targetBox = clsx(TEXT_LINK_TARGET_LAYOUT[layout], TEXT_LINK_TARGET_SHAPE)
  const look =
    variant === 'action'
      ? clsx(TEXT_LINK_LAYOUT, sized, TEXT_LINK_ACTION_TEXT)
      : variant === 'underlined'
        ? clsx(TEXT_LINK_LAYOUT, sized, 'underline underline-offset-4')
        : variant === 'inline'
          ? clsx('text-info underline decoration-1 underline-offset-2 hover:decoration-2', sized)
          : variant === 'cell'
            ? clsx(targetBox, isCurrent ? TEXT_LINK_CURRENT : TEXT_LINK_ACTION_TEXT, mono && 'font-mono', sized)
            : clsx(
                targetBox,
                'underline-offset-4',
                isCurrent ? TEXT_LINK_CURRENT : clsx('hover:underline', tone === 'ink-3' && 'text-ink-3'),
                sized
              )
  return (
    <Link
      href={href}
      className={clsx(look, className)}
      aria-current={isCurrent ? 'true' : undefined}
      scroll={scroll}
      target={target}
      rel={rel}
      title={title}
      id={id}
      aria-label={ariaLabel}
    >
      {children}
    </Link>
  )
}

/** A status chip: the kit's Badge (transparent fill, a border in the tone's accent; owner decision Q8). Tone only: no className. */
export function Badge({ children, tone = 'neutral' }: { children: ReactNode; tone?: Tone }) {
  return <KitBadge tone={tone}>{children}</KitBadge>
}

// — Button ——————————————————————————————————————————————————————————————————
// The single button primitive. Before this, every action/control component
// hand-rolled its own <button> className (divergent radius, padding, tone,
// disabled, focus). Variants:
//   solid   — the primary commit in a surface (e.g. Save)
//   outline — bordered; tone="danger" makes it a destructive one
//   ghost   — chromeless, for icon/secondary controls
//   link    — TextLink's action look (24px row, medium info text, underline on
//             hover) on a <button>, for an action that is not a navigation;
//             `linkSize` sets the text size and tone="danger" a destructive one
//
// Size "md" (without href) is the kit's Button, 44px tall: solid is the kit's
// primary (brand blue), outline its default, outline tone="danger" its danger,
// ghost its ghost. Size "sm" (the default), `href` and `link` stay on the local
// markup below until the kit has a compact size and link-shaped buttons; `link`
// stays local after that too, as TextLink's twin.
type ButtonVariant = 'solid' | 'outline' | 'ghost' | 'link'

/** The tones a Button takes: the kit button has a neutral and a danger form, nothing else. */
type ButtonTone = 'neutral' | 'danger'

const KIT_VARIANT = { solid: 'primary', outline: undefined, ghost: 'ghost' } as const

const BTN_SIZE: Record<'sm' | 'md', string> = {
  sm: 'px-2.5 py-1 text-label',
  md: 'px-4 py-2 text-body',
}

// The Button link variant's ink per tone: danger is the danger ink, every
// other tone keeps the info blue.
const BUTTON_LINK_INK: Partial<Record<Tone, keyof typeof LINK_INK>> = { danger: 'danger' }

const BTN_OUTLINE_TONE: Record<ButtonTone, string> = {
  neutral: 'border-line-control bg-card text-ink hover:border-line-strong hover:bg-hover',
  danger:
    'border-line-control bg-danger/10 text-danger hover:border-danger',
}

/**
 * An icon-only button: the kit's IconButton (44px square). `label` is its
 * accessible name; the icon is decoration. `className` is placement only: the
 * kit class draws the size, ink, edge and hover.
 */
export function IconButton({
  label,
  children,
  variant = 'ghost',
  className,
  ...rest
}: {
  label: string
  children: ReactNode
  /** `ghost` (default) has no edge until hover; `default` is the kit's bordered button. */
  variant?: 'default' | 'ghost'
  className?: string
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label' | 'children' | 'className'>) {
  return (
    <KitIconButton label={label} className={clsx(variant === 'ghost' && 'jhp-btn--ghost', className) || undefined} {...rest}>
      {children}
    </KitIconButton>
  )
}

/**
 * A row of mutually exclusive options, one of them current: the kit's
 * SegmentedControl, native radios in a labelled radio group sharing one name,
 * so the browser supplies arrow-key movement.
 *
 * LanguageSwitcher once built this inline twice, for language and currency,
 * and the app's own version collected those copies; the control is now the
 * kit's, and this wrapper keeps the app's props.
 *
 * The table filter chips are a different shape: they are links, because a
 * filter is a URL, and there can be more of them than fit a segmented row. They
 * live in FilterBar.
 */
export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  label,
  className,
}: {
  value: T
  options: { value: T; label: string }[]
  onChange: (value: T) => void
  label: string
  className?: string
}) {
  const name = useId()
  return <KitSegmentedControl label={label} name={name} options={options} value={value} onChange={onChange} className={className} />
}

export function Button({
  children,
  variant = 'outline',
  tone = 'neutral',
  size = 'sm',
  linkSize = 'caption',
  loading = false,
  href,
  className,
  disabled,
  type = 'button',
  ref,
  ...rest
}: {
  children: ReactNode
  variant?: ButtonVariant
  tone?: ButtonTone
  size?: 'sm' | 'md'
  /** `link` only: the text size (default caption, as TextLink's action link). */
  linkSize?: 'caption' | 'label' | 'body'
  /** Show a busy state: disables the control and marks it aria-busy (caller supplies the label text). */
  loading?: boolean
  /** Render as a Next.js <Link> instead of a <button>. */
  href?: string
  /**
   * Reaches the local <button> only (sm, href, link). The kit Button's props
   * have no `ref` until the kit's compact size lands, so an md button drops it;
   * no md call site passes one (ConfirmSubmitButton, the one ref user, is sm).
   */
  ref?: Ref<HTMLButtonElement>
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  const isDisabled = disabled || loading
  if (variant !== 'link' && size === 'md' && !href) {
    const kitVariant = variant === 'outline' ? (tone === 'danger' ? 'danger' : 'default') : KIT_VARIANT[variant]
    return (
      <KitButton
        {...rest}
        type={type}
        variant={kitVariant}
        disabled={isDisabled}
        aria-busy={loading || undefined}
        className={className}
      >
        {children}
      </KitButton>
    )
  }
  const cls = clsx(
    // Disabled is the kit's .jhp-btn:disabled recipe (tertiary text, card fill, default edge), never an opacity
    // fade. Tailwind emits disabled: after hover:, so a hovered disabled button keeps this look. Ghost and link
    // stay chromeless, as .jhp-btn--ghost:disabled does; the fill and edge are chosen per variant so no element
    // carries two disabled: background classes.
    'inline-flex items-center justify-center gap-1.5 font-medium transition-colors',
    'disabled:cursor-not-allowed disabled:text-ink-3 disabled:no-underline',
    // The link variant is TextLink's action link, so a link-looking button and a
    // link agree. tone="danger" swaps the info blue for the danger ink (one
    // colour class, never two); every other tone keeps the info blue.
    variant === 'link'
      ? clsx(TEXT_LINK_LAYOUT, linkText(BUTTON_LINK_INK[tone] ?? 'info'), TEXT_LINK_SIZE[linkSize])
      : clsx('rounded-sm border', BTN_SIZE[size]),
    (variant === 'solid' || variant === 'outline') && 'disabled:border-line disabled:bg-card',
    variant === 'solid' && 'border-ink bg-ink text-card hover:brightness-110 disabled:filter-none',
    variant === 'outline' && BTN_OUTLINE_TONE[tone],
    variant === 'ghost' && 'border-transparent text-ink-2 hover:bg-hover hover:text-ink disabled:border-transparent disabled:bg-transparent',
    className
  )

  if (href && !isDisabled) {
    return (
      <Link href={href} className={cls}>
        {children}
      </Link>
    )
  }
  return (
    <button ref={ref} type={type} disabled={isDisabled} aria-busy={loading || undefined} className={cls} {...rest}>
      {children}
    </button>
  )
}
