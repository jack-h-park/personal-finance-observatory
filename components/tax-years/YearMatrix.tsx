import type { ReactNode } from 'react'
import { Badge, EmptyCell, Note, Signed, Table, Tbody, Td, Th, Tr } from '@/components/ui'
import { formatKrw, formatUsd } from '@/lib/currency'
import { TaxFigure } from '@/components/tax-years/TaxFigure'
import type { BucketTotals } from '@/lib/tax-years/ledger'
import { krLeftOut, krTaxedTotal, usGain, usLeftOut, usTotal, type YearView } from '@/lib/tax-years/view'
import type { getPageCopy } from '@/lib/ui-copy'

type Copy = ReturnType<typeof getPageCopy<'taxYears'>>

const Sub = ({ children }: { children: ReactNode }) => <span className="block text-label text-ink-3">{children}</span>

/** Korea's measure: the taxed gain, or a Korean security's untaxed one, marked as not in the total. */
function KoreaGain({ bucket, copy }: { bucket: BucketTotals; copy: Copy }) {
  if (bucket.krGainKrw != null) {
    return (
      <>
        <Signed value={bucket.krGainKrw} format={formatKrw} />
        {bucket.missingKrw > 0 ? <Sub>{copy.matrix.missing(bucket.missingKrw)}</Sub> : null}
      </>
    )
  }
  const domestic = bucket.bucket === 'kr_stock' || bucket.bucket === 'kr_fund'
  if (!domestic || bucket.krMeasuredKrw == null) return <EmptyCell />
  return (
    <span className="text-ink-3">
      <Signed value={bucket.krMeasuredKrw} format={formatKrw} className="!text-ink-3" />
      <Sub>{copy.matrix.untaxedFigure}</Sub>
    </span>
  )
}

function KoreaTax({ bucket, copy, filed }: { bucket: BucketTotals; copy: Copy; filed: boolean }) {
  const treatments = bucket.krTreatments
  // One return taxes every bucket together, so a bucket has no amount of its own.
  if (treatments.includes('taxed')) return <span className="text-ink-3">{filed ? copy.figure.inTotal : copy.notRecorded}</span>
  if (treatments.includes('check')) return <Badge tone="warning">{copy.matrix.check}</Badge>
  if (treatments.includes('not_yet')) return <span>{copy.matrix.notYet}</span>
  if (treatments.includes('dividend_income')) return <span>{copy.matrix.dividend}</span>
  return <span>{bucket.bucket === 'kr_stock' ? copy.matrix.notTaxedDomestic : copy.matrix.notTaxed}</span>
}

function UsGain({ bucket, copy }: { bucket: BucketTotals; copy: Copy }) {
  const gain = usGain(bucket)
  return (
    <>
      {gain == null ? <EmptyCell /> : <Signed value={gain} format={formatUsd} />}
      {bucket.missingUsd > 0 ? <Sub>{copy.matrix.missing(bucket.missingUsd)}</Sub> : null}
      {bucket.bucket === 'unclassified' ? <Sub>{copy.matrix.notInTotal}</Sub> : null}
    </>
  )
}

/** Asset by country for one year. The US nets every asset together, so its tax and carry are one cell. */
export function YearMatrix({ view, copy, caption }: { view: YearView; copy: Copy; caption: string }) {
  const { ledger, carryOut } = view
  const usTax = (
    <>
      <TaxFigure figure={view.us.tax} format={formatUsd} copy={copy} />
      {view.us.tax.value != null ? <Sub>{copy.figure.bothOnly}</Sub> : null}
      {view.us.excludedLots > 0 ? <Sub>{copy.figure.excluded(view.us.excludedLots)}</Sub> : null}
    </>
  )
  const usCarry = carryOut ? (
    <TaxFigure figure={{ value: carryOut.shortUsd + carryOut.longUsd, status: carryOut.status }} format={formatUsd} copy={copy} />
  ) : null
  const columns = copy.matrix.columns
  const notRecorded = <span className="text-ink-3">{copy.notRecorded}</span>
  return (
    <>
      <Table scroll minWidth="52rem">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-line text-left text-label text-ink-3">
            <Th scope="col" density="padded">{columns.asset}</Th>
            {[columns.krGain, columns.krTax, columns.krCarry, columns.usGain, columns.usTax, columns.usCarry].map((label) => (
              <Th key={label} scope="col" density="padded" align="right">
                {label}
              </Th>
            ))}
          </tr>
        </thead>
        <Tbody>
          {ledger.buckets.map((bucket, index) => (
            <Tr key={bucket.bucket} hover={false}>
              <Th scope="row" density="padded">
                {copy.buckets[bucket.bucket]}
                {bucket.bucket === 'gold' ? <Sub>{copy.matrix.collectible}</Sub> : null}
                {bucket.bucket === 'kr_fund' ? <Sub>{copy.matrix.pfic}</Sub> : null}
              </Th>
              <Td density="padded" align="right">
                <KoreaGain bucket={bucket} copy={copy} />
              </Td>
              <Td density="padded" align="right">
                <KoreaTax bucket={bucket} copy={copy} filed={view.korea.tax.value != null} />
              </Td>
              <Td density="padded" align="right">
                {bucket.krTreatments.includes('taxed') ? notRecorded : <EmptyCell />}
              </Td>
              <Td density="padded" align="right">
                <UsGain bucket={bucket} copy={copy} />
              </Td>
              {index === 0 ? (
                <>
                  <td rowSpan={ledger.buckets.length} className="border-l border-line-subtle px-3 py-2 text-right align-middle">
                    {usTax}
                  </td>
                  <td rowSpan={ledger.buckets.length} className="px-3 py-2 text-right align-middle">
                    {usCarry ?? notRecorded}
                  </td>
                </>
              ) : null}
            </Tr>
          ))}
          <Tr hover={false}>
            <Th scope="row" density="padded">
              {copy.matrix.total}
            </Th>
            <Td density="padded" align="right">
              <Signed value={krTaxedTotal(ledger)} format={formatKrw} className="font-medium" />
              {krLeftOut(ledger) > 0 ? <Sub>{copy.matrix.notCounted(krLeftOut(ledger))}</Sub> : null}
            </Td>
            <Td density="padded" align="right">
              <TaxFigure figure={view.korea.tax} format={formatKrw} copy={copy} />
            </Td>
            <Td density="padded" align="right">
              {notRecorded}
            </Td>
            <Td density="padded" align="right">
              <Signed value={usTotal(ledger)} format={formatUsd} className="font-medium" />
              {usLeftOut(ledger) > 0 ? <Sub>{copy.matrix.notCounted(usLeftOut(ledger))}</Sub> : null}
            </Td>
            <Td density="padded" align="right">
              <TaxFigure figure={view.us.tax} format={formatUsd} copy={copy} />
            </Td>
            <Td density="padded" align="right">
              {usCarry ?? notRecorded}
            </Td>
          </Tr>
        </Tbody>
      </Table>
      <div className="mt-2">
        <Note size="caption">{copy.matrix.note}</Note>
      </div>
    </>
  )
}
