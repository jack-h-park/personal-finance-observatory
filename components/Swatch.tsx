import { clsx } from 'clsx'
import { createElement, type ReactNode } from 'react'

const SWATCH_SIZE = { sm: 'h-2 w-2', md: 'h-2.5 w-2.5' } as const

/**
 * The colour dot beside a series or category name. Chart legends, table
 * legends and share summaries drew seven copies of it by hand; this is the
 * one sanctioned inline-background swatch (G28). `placement="text"` sits it
 * in a run of text instead of a flex row.
 */
export function Swatch({
  color,
  size = 'sm',
  placement = 'flex',
}: {
  color: string
  size?: keyof typeof SWATCH_SIZE
  placement?: 'flex' | 'text'
}) {
  return (
    <span
      aria-hidden="true"
      className={clsx('inline-block shrink-0 rounded-pill', SWATCH_SIZE[size], placement === 'text' && 'mr-2 align-middle')}
      style={{ backgroundColor: color }}
    />
  )
}

const LEGEND_TONE = { inherit: '', 'ink-2': 'text-ink-2', 'ink-3': 'text-ink-3' } as const

/** A swatch and its name, one legend entry. `tone` names the ink as Disclosure does: ink-2, ink-3, or inherit the parent's. */
export function LegendItem({
  color,
  children,
  as = 'span',
  tone = 'inherit',
  size = 'sm',
}: {
  color: string
  children: ReactNode
  as?: 'span' | 'li' | 'div'
  tone?: keyof typeof LEGEND_TONE
  size?: keyof typeof SWATCH_SIZE
}) {
  return createElement(
    as,
    { className: clsx('inline-flex items-center gap-1.5', LEGEND_TONE[tone]) },
    <Swatch color={color} size={size} />,
    children
  )
}
