import { clsx } from 'clsx'
import type { ReactNode } from 'react'
import { EMPTY_VALUE } from '@/lib/format'

// — Table ————————————————————————————————————————————————————————————————
// A thin shell over the raw <table>/<thead>/<tbody> markup that every data page
// re-typed by hand. Sorting lives in the pages that need it; DataTable grows a
// sortable header in P2.
const CELL_ALIGN = { left: '', right: 'text-right', center: 'text-center' } as const

// Cell padding. `flush` is the data tables' rhythm (no left padding, a gap on
// the right); `padded` and `spacious` pad all four sides, for the bordered
// tables that set p-2 or p-3 by hand. One padding source per cell, so a `p-*`
// never meets a `py-*` on the same element. `grid` is the bordered matrix
// rhythm (/accounts/connections): 8px all round, 16px at the sides from `sm` up.
// Its body cells centre vertically; its column headers sit at the top, set
// here rather than by the caller so two vertical-align utilities never meet
// on one cell.
const TH_DENSITY = { flush: 'pb-2 pr-3', padded: 'p-2', spacious: 'p-3', grid: 'p-2 align-top sm:px-4' } as const
const TD_DENSITY = { flush: 'py-2 pr-3', padded: 'p-2', spacious: 'p-3', grid: 'p-2 align-middle sm:px-4' } as const
export type TableDensity = keyof typeof TH_DENSITY

export function Table({
  children,
  minWidth,
  scroll,
  label,
  size = 'body',
  className,
}: {
  children: ReactNode
  /** Text size for the whole table. A caller must not put a `text-*` size in
   *  `className`: both would land on the same element and which one won came
   *  down to the order Tailwind happened to emit them in. DataTable asked for
   *  `text-[12px]` that way and got 13px for its trouble, on all 35 tables. */
  size?: 'body' | 'caption'
  /** Min width before the table scrolls horizontally. Defaults to the standard
   *  "48rem" when `scroll` is set — override only when the column set truly
   *  needs more room (keep table breakpoints consistent across pages). */
  minWidth?: string
  /** Wrap in a horizontally-scrollable container that bleeds to the card edges. */
  scroll?: boolean
  /** `scroll` only: names the scroller as a region, so a keyboard user who
   *  tabs onto it hears what it holds. A scroll table is named once, by its
   *  caption: a table with a `<caption>` takes no `label`, or a screen reader
   *  announces the same name twice. Keep `label` for a scroll table that
   *  cannot take a caption, and pass the visible heading text of the card or
   *  section it sits in; never write new copy for it. */
  label?: string
  className?: string
}) {
  const mw = minWidth ?? (scroll ? '48rem' : undefined)
  const table = (
    // break-keep: Korean otherwise breaks between any two characters, so a crowded
    // column shrinks to one character per line instead of scrolling sideways.
    <table className={clsx('w-full break-keep', size === 'caption' ? 'text-caption' : 'text-body', className)} style={mw ? { minWidth: mw } : undefined}>
      {children}
    </table>
  )
  // tabIndex makes the scroller reachable: a table wider than its card can only
  // be scrolled sideways with a pointer otherwise, so a keyboard user cannot
  // read the right-hand columns at all. axe reports this on six pages.
  // role="region" only with a label: a region has to be named, so an unnamed
  // scroller stays a plain focusable div.
  return scroll ? (
    <div tabIndex={0} role={label ? 'region' : undefined} aria-label={label || undefined} className="-mx-4 overflow-x-auto px-4">
      {table}
    </div>
  ) : table
}

export function Thead({ children }: { children: ReactNode }) {
  return (
    <thead>
      <tr className="border-b border-line text-left text-label uppercase tracking-[0.06em] [&:lang(ko)]:tracking-normal text-ink-3">
        {children}
      </tr>
    </thead>
  )
}

/**
 * A header cell. `scope="row"` is a row header: it sits in a body row, so it
 * pads like a `Td` of the same density, and it sets `text-left` itself because
 * no `Thead` row sets the alignment there and a `th` centres by default.
 */
export function Th({
  children,
  align = 'left',
  density = 'flush',
  scope,
  className,
}: {
  children?: ReactNode
  align?: 'left' | 'right' | 'center'
  density?: TableDensity
  scope?: 'col' | 'row'
  className?: string
}) {
  const row = scope === 'row'
  return (
    <th
      scope={scope}
      className={clsx(
        row ? TD_DENSITY[density] : TH_DENSITY[density],
        'font-medium',
        row && align === 'left' ? 'text-left' : CELL_ALIGN[align],
        className
      )}
    >
      {children}
    </th>
  )
}

export function Tbody({ children }: { children: ReactNode }) {
  return <tbody className="divide-y divide-[color:var(--border-subtle)]">{children}</tbody>
}

/**
 * `hover={false}` drops the row hover, for tables whose rows are not scanned
 * across. `id` makes the row a link target (`#version-…`).
 */
export function Tr({
  children,
  hover = true,
  id,
  className,
}: {
  children: ReactNode
  hover?: boolean
  id?: string
  className?: string
}) {
  return (
    <tr id={id} className={clsx('align-top', hover && 'hover:bg-row-hover', className)}>
      {children}
    </tr>
  )
}

export function Td({
  children,
  align = 'left',
  density = 'flush',
  className,
}: {
  children?: ReactNode
  align?: 'left' | 'right' | 'center'
  density?: TableDensity
  className?: string
}) {
  return <td className={clsx(TD_DENSITY[density], CELL_ALIGN[align], className)}>{children}</td>
}

/**
 * A missing value in a cell, in muted ink. The default is `EMPTY_VALUE`, a
 * dash in every language, so it picks no language; a word such as
 * `copy.none` is passed as children.
 */
export function EmptyCell({ children = EMPTY_VALUE }: { children?: ReactNode }) {
  return <span className="text-ink-3">{children}</span>
}
