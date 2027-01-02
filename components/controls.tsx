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
// Every variant but `link` is the kit's Button: solid is the kit's primary
// (brand blue), outline its default, outline tone="danger" its danger, ghost its
// ghost. Size "md" is 44px tall, "sm" (the default) the kit's 32px compact
// button. With `href` the same kit classes go on next/link's Link, because a
// server page cannot hand Link to the kit's client module. `link` stays local,
// as TextLink's twin: the kit has no link primitive.
type ButtonVariant = 'solid' | 'outline' | 'ghost' | 'link'

/** The tones a Button takes: the kit button has a neutral and a danger form, nothing else. */
type ButtonTone = 'neutral' | 'danger'

type KitButtonVariant = 'default' | 'primary' | 'ghost' | 'danger'

const KIT_VARIANT = { solid: 'primary', ghost: 'ghost' } as const

/** The kit modifier class per kit variant, for a Button drawn on a Link. */
const KIT_VARIANT_CLASS: Record<KitButtonVariant, string | undefined> = {
  default: undefined,
  primary: 'jhp-btn--primary',
  ghost: 'jhp-btn--ghost',
  danger: 'jhp-btn--danger',
}

// The Button link variant's ink per tone: danger is the danger ink, neutral
// keeps the info blue.
const BUTTON_LINK_INK: Partial<Record<ButtonTone, keyof typeof LINK_INK>> = { danger: 'danger' }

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
    <KitIconButton label={label} variant={variant} className={className} {...rest}>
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
  scroll,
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
  /** Render as a Next.js <Link> instead of a <button>; a disabled one renders a disabled button. */
  href?: string
  /** With `href`: false keeps the reader's place, for a link that only adds to the page. */
  scroll?: boolean
  /** Reaches the rendered <button>: the kit's, or the local one of the link variant. A Link takes none. */
  ref?: Ref<HTMLButtonElement>
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  const isDisabled = disabled || loading
  if (variant !== 'link') {
    const kitVariant: KitButtonVariant = variant === 'outline' ? (tone === 'danger' ? 'danger' : 'default') : KIT_VARIANT[variant]
    if (href && !isDisabled) {
      return (
        <Link href={href} scroll={scroll} className={clsx('jhp-btn', KIT_VARIANT_CLASS[kitVariant], size === 'sm' && 'jhp-btn--sm', className)}>
          {children}
        </Link>
      )
    }
    return (
      <KitButton
        {...rest}
        ref={ref}
        type={type}
        variant={kitVariant}
        size={size}
        disabled={isDisabled}
        aria-busy={loading || undefined}
        className={className}
      >
        {children}
      </KitButton>
    )
  }
  // The link variant is TextLink's action link, so a link-looking button and a
  // link agree. tone="danger" swaps the info blue for the danger ink (one colour
  // class, never two); neutral keeps the info blue. Disabled is the tertiary
  // ink with no underline, never an opacity fade.
  const cls = clsx(
    'inline-flex items-center justify-center gap-1.5 font-medium transition-colors',
    'disabled:cursor-not-allowed disabled:text-ink-3 disabled:no-underline',
    TEXT_LINK_LAYOUT,
    linkText(BUTTON_LINK_INK[tone] ?? 'info'),
    TEXT_LINK_SIZE[linkSize],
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
