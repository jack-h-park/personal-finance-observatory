import { clsx } from 'clsx'
import Link from 'next/link'
import { Fragment, type CSSProperties, type ReactNode } from 'react'
import { EmptyState, HelpPopover, Table } from '@/components/ui'
import { CommonLabel } from '@/components/LanguageProvider'
import { nextSort, type SortDirection, type TableSort } from '@/lib/table-sort'

export type DataTableColumn<Row = any> = {
  key: string
  label: ReactNode
  /** `center` is for a column of checkboxes or icons, where a left edge reads
   *  as ragged under a centred header. */
  align?: 'left' | 'right' | 'center'
  render?: (row: Row) => ReactNode
  /** Short, plain-language explanation for a domain term or calculation. */
  description?: ReactNode
  /** Hide lower-priority columns on smaller screens while preserving them in horizontal layouts.
   *  `wide` shows only from 2xl, for detail a 1440px screen cannot fit beside the essentials;
   *  `widest` only from 1800px, for a table that a 1536px screen cannot fit either. */
  priority?: 'primary' | 'secondary' | 'tertiary' | 'wide' | 'widest'
  nowrap?: boolean
  /** Make the header a sort control. Requires the table to be given `sortHref`. */
  sortable?: boolean
  /** The value this column sorts on, when the cell renders something else —
   *  a badge showing "KR", a formatted amount, a linked ticker. Defaults to
   *  `row[key]`. */
  sortValue?: (row: Row) => string | number | null | undefined
  /** Direction a first click on this column should produce. Numbers read best
   *  largest-first, text A-Z. */
  sortFirst?: SortDirection
}

// A pinned cell must be opaque, or the cells scrolling under it show through.
// It keeps the card colour and lays the row's fill over it as an inset shadow:
// it matches the row and still hides what is beneath. The open tint is
// translucent like the open row; the hover fill is opaque like the hovered row.
const PINNED_OPEN_TINT = 'inset 0 0 0 100vmax color-mix(in srgb, var(--bg-sunken) 60%, transparent)'
const PINNED_HOVER_TINT = 'inset 0 0 0 100vmax var(--bg-row-hover)'
const PINNED_CLASS = 'sticky -left-4 z-[1] bg-card border-r border-line-subtle md:border-r-0'
const PINNED_OPEN_STYLE = { boxShadow: PINNED_OPEN_TINT }
// Read by the hover class below, which cannot hold the shadow's spaces itself.
const PINNED_HOVER_STYLE = { '--pinned-hover': PINNED_HOVER_TINT } as CSSProperties

const PRIORITY_CLASS = {
  primary: '',
  secondary: 'hidden md:table-cell',
  tertiary: 'hidden xl:table-cell',
  wide: 'hidden 2xl:table-cell',
  widest: 'hidden min-[1800px]:table-cell',
} as const

export function DataTable<Row = any>({
  columns,
  rows,
  caption,
  emptyMessage,
  getRowKey,
  sort,
  sortHref,
  minWidth,
  expandedRowKey,
  renderExpanded,
  footerRows,
  pinFirstColumn = false,
  size = 'body',
}: {
  /** `Row` is inferred from `rows` alone, so a column that annotates its
   *  `render` parameter with a narrower type does not decide it. */
  columns: DataTableColumn<NoInfer<Row>>[]
  rows: Row[]
  caption?: string
  emptyMessage?: ReactNode
  getRowKey?: (row: Row, index: number) => string | number
  /** The sort currently applied, so the header can show and reverse it. */
  sort?: TableSort | null
  /** Builds the link a header cell points at. Without it, `sortable` columns
   *  render as plain headers — a sort control that cannot change the URL would
   *  be a lie. */
  sortHref?: (sort: TableSort) => string
  /** Width below which the table scrolls sideways. Defaults to the standard
   *  48rem; lower it only for a table that lives in a half-width card. */
  minWidth?: string
  /** The row whose `getRowKey` equals this gets `renderExpanded` drawn in one
   *  full-width row directly beneath it — a drill-down that opens where the
   *  reader clicked rather than at the bottom of the page. */
  expandedRowKey?: string | number | null
  renderExpanded?: (row: Row) => ReactNode
  /** Summary rows drawn in a `tfoot` under the body, one cell per column key
   *  (a missing key is an empty cell). Each column keeps its alignment and
   *  priority, so a total sits under the figures it sums. */
  footerRows?: Record<string, ReactNode>[]
  /** Keep the first column in view while the table scrolls sideways, so each
   *  row stays named on a narrow screen. */
  pinFirstColumn?: boolean
  /** Text size for the whole table, passed to `Table`. */
  size?: 'body' | 'caption'
}) {
  if (rows.length === 0) return <EmptyState>{emptyMessage ?? <CommonLabel label="noRows" />}</EmptyState>

  return (
    <Table scroll minWidth={minWidth ?? '48rem'} size={size} className="border-separate border-spacing-0">
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        <thead>
          <tr>
            {columns.map((col, colIndex) => (
              <th
                key={col.key}
                scope="col"
                aria-sort={
                  col.sortable && sortHref
                    ? sort?.key === col.key
                      ? sort.direction === 'asc'
                        ? 'ascending'
                        : 'descending'
                      : 'none'
                    : undefined
                }
                className={clsx(
                  'sticky top-0 z-10 border-b border-line bg-card px-3 py-2 text-left font-medium text-ink-3',
                  pinFirstColumn && colIndex === 0 && '-left-4 z-20 border-r border-line-subtle md:border-r-0',
                  PRIORITY_CLASS[col.priority ?? 'primary'],
                  col.nowrap && 'whitespace-nowrap'
                )}
              >
                <span
                  className={clsx(
                    'inline-flex items-center',
                    col.align === 'right' && 'w-full justify-end text-right',
                    col.align === 'center' && 'w-full justify-center text-center'
                  )}
                >
                  {col.sortable && sortHref ? (
                    <Link
                      href={sortHref(nextSort(sort ?? null, col.key, col.sortFirst))}
                      scroll={false}
                      className="inline-flex items-center gap-1 rounded-sm hover:text-ink"
                    >
                      {col.label}
                      <span aria-hidden className={clsx('text-micro', sort?.key === col.key ? 'text-info' : 'text-ink-3')}>
                        {sort?.key === col.key ? (sort.direction === 'asc' ? '▲' : '▼') : '↕'}
                      </span>
                    </Link>
                  ) : (
                    col.label
                  )}
                  {/* Help opens away from the edge it would hang past: a centred
                      panel on the last column, or on a right-aligned figure
                      next to a narrow last column, widens the table's scroll.
                      A right-aligned header's "i" sits at its right edge, so
                      its panel opens leftward from there. */}
                  {col.description ? (
                    <HelpPopover align={colIndex === columns.length - 1 || col.align === 'right' ? 'right' : colIndex === 0 ? 'left' : 'center'}>
                      {col.description}
                    </HelpPopover>
                  ) : null}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => {
            const rowKey = getRowKey?.(row, i) ?? (row as { id?: string | number }).id ?? i
            const expanded = renderExpanded && expandedRowKey != null && rowKey === expandedRowKey
            return (
            <Fragment key={rowKey}>
            {/* The open row shares the panel's tint, so the panel reads as its own. */}
            <tr className={clsx('group border-b border-line-subtle', expanded ? 'bg-sunken/60' : 'hover:bg-row-hover')}>
              {columns.map((col, colIndex) => (
                <td
                  key={col.key}
                  style={pinFirstColumn && colIndex === 0 ? (expanded ? PINNED_OPEN_STYLE : PINNED_HOVER_STYLE) : undefined}
                  className={clsx(
                    pinFirstColumn && colIndex === 0 && PINNED_CLASS,
                    pinFirstColumn && colIndex === 0 && !expanded && 'group-hover:[box-shadow:var(--pinned-hover)]',
                    'px-3 py-2.5 align-top text-ink-2',
                    expanded ? 'border-b-0' : 'border-b border-line-subtle',
                    col.align === 'right' && 'text-right tabular-nums',
                    col.align === 'center' && 'text-center',
                    PRIORITY_CLASS[col.priority ?? 'primary'],
                    col.nowrap && 'whitespace-nowrap'
                  )}
                >
                  {col.render ? col.render(row) : (row as Record<string, ReactNode>)[col.key]}
                </td>
              ))}
            </tr>
            {expanded ? (
              <tr>
                <td colSpan={columns.length} className="border-b border-line bg-sunken/60 px-3 py-3">
                  {renderExpanded(row)}
                </td>
              </tr>
            ) : null}
            </Fragment>
            )
          })}
        </tbody>
        {footerRows && footerRows.length > 0 ? (
          <tfoot>
            {footerRows.map((cells, index) => (
              <tr key={index}>
                {columns.map((col, colIndex) => (
                  <td
                    key={col.key}
                    className={clsx(
                      'px-3 py-2 align-top text-ink-2',
                      pinFirstColumn && colIndex === 0 && PINNED_CLASS,
                      index === 0 && 'border-t border-line',
                      col.align === 'right' && 'text-right tabular-nums',
                      col.align === 'center' && 'text-center',
                      PRIORITY_CLASS[col.priority ?? 'primary'],
                      col.nowrap && 'whitespace-nowrap'
                    )}
                  >
                    {cells[col.key] ?? null}
                  </td>
                ))}
              </tr>
            ))}
          </tfoot>
        ) : null}
    </Table>
  )
}
