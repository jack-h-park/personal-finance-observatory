import { Badge } from '@/components/ui'
import type { Figure } from '@/lib/tax-years/view'
import { TAX_FIGURE_STATUS_TONE } from '@/lib/tone'
import type { getPageCopy } from '@/lib/ui-copy'

type Copy = ReturnType<typeof getPageCopy<'taxYears'>>

/** A tax amount with how far it is confirmed; with no amount, only the status, never a zero. */
export function TaxFigure({ figure, format, copy }: { figure: Figure; format: (value: number) => string; copy: Copy }) {
  if (figure.value == null) return <span className="text-ink-3">{copy.figure.status[figure.status]}</span>
  return (
    <span className="inline-flex flex-wrap items-baseline justify-end gap-x-1.5">
      <span className="tabular-nums">{format(figure.value)}</span>
      <Badge tone={TAX_FIGURE_STATUS_TONE[figure.status]}>{copy.figure.status[figure.status]}</Badge>
    </span>
  )
}
