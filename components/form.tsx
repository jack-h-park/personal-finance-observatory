import { clsx } from 'clsx'
import { Children, cloneElement, useId } from 'react'
import type { InputHTMLAttributes, ReactElement, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react'
import { HelpPopover } from '@/components/HelpPopover'
import { Label } from '@/components/ui'

/**
 * The form controls, in one place.
 *
 * There were 27 raw `<input>` and `<select>` elements across nine files and no
 * Select primitive at all, so selects alone carried three different paddings
 * and two different text sizes for the same job. `app/tax-settings/fields.tsx`
 * was a generic form kit misfiled under one page; it is promoted here.
 *
 * Every control here shows a visible focus ring. That is not a style choice:
 * nine of the controls this replaced set `outline-none` and put nothing in its
 * place, so tabbing through the tax settings form moved an invisible cursor.
 * The ring is the kit's `:focus-visible` ring (`--focus-ring`, in
 * jhp-app-theme.css), so it appears for keyboard users and stays out of the way
 * of the mouse. No control here may set its own ring or remove the outline:
 * a Tailwind `ring-*` replaces the kit's box-shadow, and `outline-none` drops
 * its forced-colors fallback (G24).
 */
const CONTROL_BASE =
  'rounded-md border border-line-control bg-control text-ink transition-colors placeholder:text-ink-3 hover:border-line-strong ' +
  'focus-visible:border-info ' +
  'disabled:cursor-not-allowed disabled:border-line disabled:text-ink-3'

/**
 * Three densities, derived from what the app already used rather than imposed.
 *
 * The sixteen controls this replaces fell into three padding/size clusters: a
 * chip-sized control inside a dense row, a slightly roomier one inside a
 * settings table, and a proper form field. Six recipes collapse onto these,
 * moving one site's font down a pixel, two sites' up, and three sites' vertical
 * padding by two — the rest keep their exact geometry.
 *
 * Font size travels WITH the padding here on purpose. Letting a caller pass its
 * own `text-*` through className would put two font-size classes on one
 * element, and which one wins comes down to the order Tailwind emits them in —
 * the trap that had already made two sizes in this codebase dead letters.
 */
const CONTROL_SIZE = {
  sm: 'px-2 py-1 text-label',
  md: 'px-2 py-1.5 text-caption',
  lg: 'px-3 py-2 text-body',
} as const

type ControlSize = keyof typeof CONTROL_SIZE

// `size` is ours, not the DOM's: <input size> and <select size> are numbers,
// and leaving both in scope resolves the prop to `never`.

export function Input({
  size = 'lg',
  className,
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> & { size?: ControlSize }) {
  return <input className={clsx(CONTROL_BASE, CONTROL_SIZE[size], className)} {...rest} />
}

export function Select({
  size = 'lg',
  className,
  children,
  ...rest
}: Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> & { size?: ControlSize }) {
  return (
    <select className={clsx(CONTROL_BASE, CONTROL_SIZE[size], className)} {...rest}>
      {children}
    </select>
  )
}

/**
 * A multi-line text field on the same recipe as `Input`. `w-full` but not
 * `block`: the textareas this replaces are inline-block, and `block` would
 * remove the descender gap beneath them. `mono` is for pasted ticker lists.
 */
export function Textarea({
  size = 'lg',
  mono = false,
  className,
  ...rest
}: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'size'> & { size?: ControlSize; mono?: boolean }) {
  return <textarea className={clsx(CONTROL_BASE, CONTROL_SIZE[size], 'w-full', mono && 'font-mono', className)} {...rest} />
}

export function Checkbox({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      type="checkbox"
      className={clsx(
        'h-4 w-4 shrink-0 accent-info',
        className
      )}
      {...rest}
    />
  )
}

/**
 * A labelled control, with an optional unit and an optional hint beneath.
 *
 * The `suffix` is inside the control's border rather than after it, so "5" and
 * "years" read as one field instead of a number next to a word.
 */
export function Field({
  label,
  name,
  defaultValue,
  suffix,
  type = 'number',
  hint,
  className,
}: {
  label: string
  name: string
  defaultValue: string | number | null
  suffix?: string
  type?: 'number' | 'text'
  hint?: ReactNode
  className?: string
}) {
  return (
    <label className={clsx('block', className)}>
      <Label as="span" className="mb-1 block">
        {label}
      </Label>
      <span className="flex items-center overflow-hidden rounded-md border border-line-control bg-control hover:border-line-strong focus-within:border-info has-[:focus-visible]:[box-shadow:var(--focus-ring)] forced-colors:has-[:focus-visible]:outline forced-colors:has-[:focus-visible]:outline-2">
        <input
          name={name}
          type={type}
          // A number input with no step validates against step 1, counted from
          // its default value: a field showing 1061.2 accepts 1062.2 and refuses
          // 1243.12, and the browser cancels the submit without a word. Amounts
          // here are cents and rates are decimals, so any value is valid.
          step={type === 'number' ? 'any' : undefined}
          defaultValue={defaultValue ?? ''}
          // The wrapper's overflow-hidden would clip this input's own kit ring, so the wrapper draws it.
          className="min-w-0 flex-1 bg-transparent px-3 py-2 text-body text-ink outline-none"
        />
        {suffix && <span className="border-l border-line-subtle px-2 text-label text-ink-3">{suffix}</span>}
      </span>
      {hint && <span className="mt-1 block text-label leading-snug text-ink-3">{hint}</span>}
    </label>
  )
}

const LABELED_ROW_SIZE = {
  label: 'text-label',
  caption: 'text-caption',
  body: 'text-body',
} as const

const MESSAGE = 'mt-1 block text-label leading-snug'

/** A hint or error shows only when it holds something: null, undefined, false and '' are absent. */
const isPresent = (node: ReactNode) => node != null && node !== false && node !== ''

type ControlProps = { id?: string; 'aria-describedby'?: string; 'aria-invalid'?: unknown }

/**
 * A label, one control, and an optional hint or error tied to it.
 *
 * The kit's `Field` links its parts through a render-prop child, which a server
 * component cannot pass. This clones its single child instead: the child keeps
 * its own `id` (or gets one from `useId`), the label names it, and the hint and
 * error describe it through `aria-describedby`. Both render outside the
 * `<label>`, so they describe the control without joining its name. Any child
 * that forwards `id` and `aria-*` to its focusable node works: `Input`,
 * `Select`, `Textarea`, `Checkbox`, or a raw native element; not `Field`,
 * which brings its own label.
 *
 *   stacked   label above the control (`caps`, `caps-micro`, `muted`, or
 *             `plain`: sentence-case label text in inherited ink, the tax
 *             calculators' look)
 *   inline    label text, then the control, on one row
 *   checkbox  the control, then its text, on one row
 *
 * `className` is placement only (basis-*, flex-1, min-w-0, max-w-*).
 */
export function LabeledControl({
  label,
  children,
  layout = 'stacked',
  labelStyle = 'caps',
  size = 'label',
  align = 'center',
  hint,
  error,
  info,
  className,
}: {
  label: ReactNode
  /** Exactly one control element that forwards id and aria-* to the focusable node. */
  children: ReactElement
  layout?: 'stacked' | 'inline' | 'checkbox'
  /** Stacked only. */
  labelStyle?: 'caps' | 'caps-micro' | 'muted' | 'plain'
  /** Inline and checkbox row text. */
  size?: keyof typeof LABELED_ROW_SIZE
  /** Checkbox only; `start` for a wrapping description. */
  align?: 'center' | 'start'
  hint?: ReactNode
  error?: ReactNode
  /** Stacked only: a HelpPopover after the label. */
  info?: ReactNode
  className?: string
}) {
  const auto = useId()
  const child = Children.only(children) as ReactElement<ControlProps>
  const id = child.props.id ?? auto
  const hintId = `${id}-hint`
  const errorId = `${id}-error`
  const hasHint = isPresent(hint)
  const hasError = isPresent(error)
  const control = cloneElement(child, {
    id,
    'aria-describedby': clsx(child.props['aria-describedby'], hasHint && hintId, hasError && errorId) || undefined,
    'aria-invalid': hasError ? true : child.props['aria-invalid'],
  })
  const indent = layout === 'checkbox' && 'pl-6'
  const messages = (
    <>
      {hasHint && (
        <span id={hintId} className={clsx(MESSAGE, 'text-ink-3', indent)}>
          {hint}
        </span>
      )}
      {hasError && (
        <span id={errorId} className={clsx(MESSAGE, 'text-danger', indent)}>
          {error}
        </span>
      )}
    </>
  )

  if (layout === 'stacked') {
    const name = info != null ? (
      <div className="mb-1.5 flex items-center">
        <Label as="label" htmlFor={id} size="micro">
          {label}
        </Label>
        <HelpPopover align="left">{info}</HelpPopover>
      </div>
    ) : labelStyle === 'muted' ? (
      <label htmlFor={id} className="block text-label text-ink-3">
        {label}
      </label>
    ) : labelStyle === 'plain' ? (
      <label htmlFor={id} className="mb-1 block text-label">
        {label}
      </label>
    ) : (
      <Label as="label" htmlFor={id} size={labelStyle === 'caps-micro' ? 'micro' : 'label'} className="mb-1 block">
        {label}
      </Label>
    )
    return (
      <div className={clsx('block', className)}>
        {name}
        {control}
        {messages}
      </div>
    )
  }

  const hasMessages = hasHint || hasError
  const rowClass =
    layout === 'inline'
      ? clsx('flex items-center gap-1.5', LABELED_ROW_SIZE[size], !hasMessages && className)
      : clsx('flex gap-2', align === 'start' ? 'items-start' : 'min-h-6 items-center', LABELED_ROW_SIZE[size], !hasMessages && className)
  const row = (
    <label className={rowClass}>
      {layout === 'inline' ? (
        <>
          {label}
          {control}
        </>
      ) : (
        <>
          {control}
          {label}
        </>
      )}
    </label>
  )
  if (!hasMessages) return row
  return (
    <div className={className}>
      {row}
      {messages}
    </div>
  )
}

/** A checkbox with its label, laid out as a settings row. */
export function CheckField({
  label,
  name,
  defaultChecked,
}: {
  label: string
  name: string
  defaultChecked: boolean
}) {
  return (
    <label className="flex items-center justify-between gap-3 rounded-md border border-line-subtle bg-sunken px-3 py-2 text-caption text-ink-2">
      <span>{label}</span>
      <Checkbox name={name} defaultChecked={defaultChecked} />
    </label>
  )
}

/** A checkbox inside a table cell, where the column header carries the label. */
export function CompactCheck({
  name,
  defaultChecked,
  label,
}: {
  name: string
  defaultChecked: boolean
  label: string
}) {
  return (
    <label className="inline-flex items-center justify-center">
      <span className="sr-only">{label}</span>
      <Checkbox name={name} defaultChecked={defaultChecked} />
    </label>
  )
}
