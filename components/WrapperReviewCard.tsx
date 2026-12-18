import { Badge, Card, Note, Signed, TextLink } from '@/components/ui'
import { DataTable } from '@/components/DataTable'
import type { WrapperReviewRow } from '@/lib/adapters/portfolio-db'
import { fmtKrw, fmtNumber } from '@/lib/format'
import type { getPageCopy } from '@/lib/ui-copy'
import { maskAccountLabel } from '@/lib/account-label'
import { WRAPPER_TREATMENT_TONE, categoryTone } from '@/lib/tone'

type WrapperReviewCopy = ReturnType<typeof getPageCopy<'taxPlanning'>>['wrapperReview']

/**
 * The tax pages' pointer to /net-worth/pension: one line counting the accounts the US
 * estimate leaves out (any treatment but `taxable`). Renders nothing when none is.
 */
export function WrapperEstimateNote({ rows, copy }: { rows: WrapperReviewRow[]; copy: WrapperReviewCopy }) {
  const outside = rows.filter((row) => row.usTreatment !== 'taxable').length
  if (outside === 0) return null
  return (
    <Note spacing="below-5">
      {copy.outsideEstimate(fmtNumber(outside))}
      <TextLink href="/net-worth/pension">{copy.seePension}</TextLink>
    </Note>
  )
}

/**
 * "Needs review for US tax": one row per account under a non-brokerage wrapper,
 * with the US treatment the policy gives it. Renders nothing when there is none.
 */
export function WrapperReviewCard({ rows, copy }: { rows: WrapperReviewRow[]; copy: WrapperReviewCopy }) {
  if (!rows.length) return null
  return (
    <Card title={copy.title} info={copy.info} spacing="below">
      {rows.some((row) => row.usTreatment === 'undecided') && (
        <Note spacing="below-3">{copy.undecidedNote}</Note>
      )}
      <DataTable
        caption={copy.title}
        rows={rows}
        getRowKey={(row: WrapperReviewRow) => `${row.wrapper}:${row.account}`}
        columns={[
          { key: 'account', label: copy.account, render: (row: WrapperReviewRow) => <span className="text-ink">{maskAccountLabel(row.account)}</span> },
          { key: 'wrapper', label: copy.wrapper, nowrap: true, render: (row: WrapperReviewRow) => copy.wrappers[row.wrapper] ?? row.wrapper },
          {
            key: 'usTreatment',
            label: copy.treatment,
            nowrap: true,
            render: (row: WrapperReviewRow) => (
              <Badge tone={categoryTone(WRAPPER_TREATMENT_TONE, row.usTreatment)}>{copy.treatments[row.usTreatment] ?? row.usTreatment}</Badge>
            ),
          },
          {
            key: 'realizedGainKrw',
            label: copy.realizedGain,
            align: 'right',
            nowrap: true,
            render: (row: WrapperReviewRow) => <Signed value={row.realizedGainKrw} format={fmtKrw} />,
          },
          {
            key: 'dividendsKrw',
            label: copy.dividends,
            align: 'right',
            nowrap: true,
            render: (row: WrapperReviewRow) => <span className="font-mono">{fmtKrw(row.dividendsKrw)}</span>,
          },
          {
            key: 'likelyPficCount',
            label: copy.likelyPfics,
            description: copy.likelyPficsInfo,
            align: 'right',
            render: (row: WrapperReviewRow) => <span className="font-mono">{fmtNumber(row.likelyPficCount)}</span>,
          },
        ]}
      />
    </Card>
  )
}
