import { clsx } from 'clsx'
import { Children, cloneElement, useId } from 'react'
import type { InputHTMLAttributes, ReactElement, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react'
import { Panel } from '@/components/card'
import { HelpPopover } from '@/components/HelpPopover'
import {
  Check as KitCheck,
  Input as KitInput,
  Select as KitSelect,
  Textarea as KitTextarea,
} from '@/components/studio-ui/ui'

/**
 * The form controls, in one place, drawn by the Studio kit (S5-5e).
 *
 * This file is the app's one door to the kit's field and control primitives
 * (S5 ruling R3; G30 lists it as a wrapper): `Input`, `Select` and `Textarea`
 * render the kit's standalone controls (`.jhp-input`), `CheckField` and
 * `CompactCheck` the kit's `Check`, and `LabeledControl` and `Field` the kit's
 * field markup (`.jhp-field`). Each keeps the app's props, so call sites do
 * not change.
 *
 * Every control shows the kit's `:focus-visible` ring (`--focus-ring`). No
 * control here may set its own ring or remove the outline: a Tailwind `ring-*`
 * replaces the kit's box-shadow, and `outline-none` drops its forced-colors
 * fallback (G24).
 *
 * `className` on a control is placement only (S5 ruling R6): margin, width,
 * flex and grid placement. Utilities load after the kit, so a height,
 * padding, font-size, border or colour utility would silently win over the
 * kit's size. A width utility is placement, and it matters here: the kit's
 * control fills its container (`inline-size: 100%`), so a control that should
 * keep its content width in a flex row or a table cell passes `w-auto`.
 */

/**
 * The app's three sizes on the kit's two. `sm` and `md` were the dense-row
 * densities (about 24px and 28px tall) and become the kit's compact control
 * (32px, 12px text); `lg`, the form field, becomes the kit's default (44px,
 * 14px text).
 */
const KIT_SIZE = { sm: 'sm', md: 'sm', lg: 'md' } as const

type ControlSize = keyof typeof KIT_SIZE

/**
 * The kit leaves the placeholder to the browser, whose default ink is not
 * held to 4.5:1 in either theme. Tertiary ink is, and it is not a property the
 * kit class sets, so it does not fight the kit.
 */
const PLACEHOLDER = 'placeholder:text-ink-3'

// `size` is ours, not the DOM's: <input size> and <select size> are numbers,
// and leaving both in scope resolves the prop to `never`.

export function Input({
  size = 'lg',
  className,
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> & { size?: ControlSize }) {
  return <KitInput {...rest} size={KIT_SIZE[size]} className={clsx(PLACEHOLDER, className)} />
}

export function Select({
  size = 'lg',
  className,
  children,
  ...rest
}: Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> & { size?: ControlSize }) {
  return (
    <KitSelect {...rest} size={KIT_SIZE[size]} className={className}>
      {children}
    </KitSelect>
  )
}

/**
 * A multi-line text field: the kit's textarea, full width like every kit
 * control. `mono` is for pasted ticker lists; the mono face changes the font
 * family only, not the kit's size.
 */
export function Textarea({
  size = 'lg',
  mono = false,
  className,
  ...rest
}: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'size'> & { size?: ControlSize; mono?: boolean }) {
  return <KitTextarea {...rest} size={KIT_SIZE[size]} className={clsx(PLACEHOLDER, mono && 'font-mono', className)} />
}

/**
 * A bare checkbox, for a table cell whose column header names it (with an
 * `aria-label`) or as the control of a `LabeledControl layout="checkbox"`.
 * It is drawn as the kit's `.jhp-check` input rule draws one (18px, brand
 * accent, no margin), so it looks the same inside a kit label and outside one.
 * The utilities stay because that kit rule is scoped to `.jhp-check`: it never
 * reaches a bare checkbox in a table cell, which would otherwise be the
 * browser's 13px box in its own accent. tests/form-kit.test.ts pins the values
 * to the kit rule, so a kit change to the check size fails there.
 */
const CHECK_INPUT = 'm-0 h-[18px] w-[18px] shrink-0 accent-[var(--brand-blue)]'

export function Checkbox({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input type="checkbox" className={clsx(CHECK_INPUT, className)} {...rest} />
}

/** A hint or error shows only when it holds something: null, undefined, false and '' are absent. */
const isPresent = (node: ReactNode) => node != null && node !== false && node !== ''

/**
 * A labelled number or text field, with an optional unit and an optional hint.
 *
 * The kit's field: its label above, its hint between the label and the
 * control. Without a `suffix` the input is the kit's field control. With one,
 * the unit sits inside the control's edge, so "5" and "years" read as one
 * field; that box is the app's own control (S5 mapping, category c for the
 * suffix only), drawn to the kit's height, edge and focus ring. The unit is
 * read after the value through `aria-describedby`.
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
  const id = useId()
  const hintId = `${id}-hint`
  const suffixId = `${id}-suffix`
  const hasHint = isPresent(hint)
  const input = (
    <input
      name={name}
      type={type}
      // A number input with no step validates against step 1, counted from
      // its default value: a field showing 1061.2 accepts 1062.2 and refuses
      // 1243.12, and the browser cancels the submit without a word. Amounts
      // here are cents and rates are decimals, so any value is valid.
      step={type === 'number' ? 'any' : undefined}
      defaultValue={defaultValue ?? ''}
      // id and aria-describedby last, in the order the kit's Field adds them.
      id={id}
      aria-describedby={clsx(suffix && suffixId, hasHint && hintId) || undefined}
      // Inside the suffix box the kit's field rule still reaches this input:
      // the box draws the edge, the height and the ring, so the input drops
      // its own (the box's overflow-hidden would clip the input's ring).
      className={suffix ? 'min-h-0 min-w-0 flex-1 border-0 bg-transparent focus-visible:shadow-none' : undefined}
    />
  )
  return (
    <div className={clsx('jhp-field', className)}>
      <label className="jhp-field__label" htmlFor={id}>
        {label}
      </label>
      {hasHint && (
        <span className="jhp-field__hint" id={hintId}>
          {hint}
        </span>
      )}
      {suffix ? (
        <span className="flex min-h-11 items-stretch overflow-hidden rounded-md border border-line-control bg-control hover:border-line-strong has-[:focus-visible]:[box-shadow:var(--focus-ring)] forced-colors:has-[:focus-visible]:outline forced-colors:has-[:focus-visible]:outline-2">
          {input}
          <span id={suffixId} className="flex items-center border-l border-line-subtle px-2 text-label text-ink-3">
            {suffix}
          </span>
        </span>
      ) : (
        input
      )}
    </div>
  )
}

type ControlProps = { id?: string; className?: string; 'aria-describedby'?: string; 'aria-invalid'?: unknown }

/**
 * Checkbox messages start under the label text: the kit's 18px box plus its
 * 8px gap (`.jhp-check`).
 */
const CHECK_TEXT_INDENT = 'pl-[26px]'

/**
 * A label, one control, and an optional hint or error tied to it: the kit's
 * field.
 *
 * The kit's `Field` component clones its child on the client. A server page
 * hands it a child React has already rendered, which can arrive as an array
 * or a lazy reference instead of an element, so the cloning happens here, on
 * the server, and this renders the kit's field markup itself (`.jhp-field`,
 * its label, hint and error classes, in the kit's order). The child keeps its
 * own `id` (or gets one from `useId`), the label names it, and the hint and
 * error describe it through `aria-describedby`; an error marks it invalid.
 * Any child that forwards `id` and `aria-*` to its focusable node works:
 * `Input`, `Select`, `Textarea`, `Checkbox`, or a raw native element; not
 * `Field`, which brings its own label.
 *
 *   stacked   the kit's field: label, hint, control, error
 *   inline    the kit's label text, then the control, on one row
 *   checkbox  the kit's check: the control, then its text, on a 44px row
 *
 * Owner ruling QB (S5-5e): every layout takes the kit's label (14px, medium,
 * primary ink). `labelStyle` and `size` are accepted and ignored, so call
 * sites stay as they are.
 *
 * `className` is placement only (basis-*, flex-1, min-w-0, max-w-*).
 */
export function LabeledControl({
  label,
  children,
  layout = 'stacked',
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
  /** @deprecated Ignored since S5-5e: every layout takes the kit's label (owner ruling QB). */
  labelStyle?: 'caps' | 'caps-micro' | 'muted' | 'plain'
  /** @deprecated Ignored since S5-5e: the label text is the kit's size (owner ruling QB). */
  size?: 'label' | 'caption' | 'body'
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
  // A wrapping description keeps the checkbox on its first line: `self-start`
  // on the control, which the kit leaves unset (placement, S5 ruling R6).
  const startAligned = layout === 'checkbox' && align === 'start'
  const control = cloneElement(child, {
    id,
    ...(startAligned ? { className: clsx(child.props.className, 'self-start') } : {}),
    'aria-describedby': clsx(child.props['aria-describedby'], hasHint && hintId, hasError && errorId) || undefined,
    'aria-invalid': hasError ? true : child.props['aria-invalid'],
  })
  const indent = layout === 'checkbox' && CHECK_TEXT_INDENT
  const hintLine = hasHint && (
    <span className={clsx('jhp-field__hint', indent)} id={hintId}>
      {hint}
    </span>
  )
  const errorLine = hasError && (
    <span className={clsx('jhp-field__error', indent)} id={errorId}>
      {error}
    </span>
  )

  if (layout === 'stacked') {
    const name = (
      <label className="jhp-field__label" htmlFor={id}>
        {label}
      </label>
    )
    return (
      <div className={clsx('jhp-field', className)}>
        {/* The popover's button stays outside the label, so it does not join the control's name. */}
        {info != null ? (
          <div className="flex items-center">
            {name}
            <HelpPopover align="left">{info}</HelpPopover>
          </div>
        ) : (
          name
        )}
        {hintLine}
        {control}
        {errorLine}
      </div>
    )
  }

  const hasMessages = hasHint || hasError
  const placement = !hasMessages && className
  const row =
    layout === 'inline' ? (
      <label className={clsx('flex items-center gap-2', placement)}>
        <span className="jhp-field__label">{label}</span>
        {control}
      </label>
    ) : (
      // The kit's Check markup (a label around its input), around the app's
      // control element.
      <label className={clsx('jhp-check', placement)}>
        {control}
        {label}
      </label>
    )
  if (!hasMessages) return row
  return (
    <div className={className}>
      {row}
      {hintLine}
      {errorLine}
    </div>
  )
}

/**
 * A checkbox with its label, as a settings row: the kit's `Check` inside an
 * outlined inset panel. The kit's 44px row sets the height, so the panel adds
 * only its row padding. The panel has no fill: the kit's checked box
 * (`--brand-blue`) is 2.99:1 on the light sunken fill and 3.23:1 on a card
 * (tests/token-contrast.test.ts, F1).
 */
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
    <Panel pad="row" fill="none">
      <KitCheck label={label} name={name} defaultChecked={defaultChecked} className="w-full" />
    </Panel>
  )
}

/** A checkbox inside a table cell, where the column header carries the label: the kit's `Check` with a visually hidden label. */
export function CompactCheck({
  name,
  defaultChecked,
  label,
}: {
  name: string
  defaultChecked: boolean
  label: string
}) {
  return <KitCheck label={<span className="sr-only">{label}</span>} name={name} defaultChecked={defaultChecked} />
}
