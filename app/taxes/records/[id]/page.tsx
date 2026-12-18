import type { Metadata } from 'next'
import { ReturnReportedAmounts } from '@/components/ReturnReportedAmounts'
import { RecordedSettlementPrincipal, TaxEvidenceLink } from '@/components/TaxHistoryDisplay'
import { getReturnReportedAmounts } from '@/lib/application/return-reported-amounts'
import { notFound } from 'next/navigation'
import { PageHeader } from '@/components/PageHeader'
import { LabeledControl, Input, Select } from '@/components/form'
import { SubmitButton } from '@/components/SubmitButton'
import { Card, FormError, Table, Tbody, Td, TextLink, Th, Thead, Tr } from '@/components/ui'
import { Columns } from '@/components/layout'
import { config } from '@/config'
import { readTaxHistory } from '@/lib/adapters/tax-history-store'
import { indexEvidenceRoot, resolveTaxEvidence } from '@/lib/application/evidence-index'
import { getTaxRecordDetail } from '@/lib/application/tax-record-detail'
import { live } from '@/lib/domain/taxes/history'
import { formatMoney } from '@/lib/domain/taxes/reconcile'
import { getLanguage } from '@/lib/i18n-server'
import { taxRecordHeading } from '@/lib/page-headings'
import { getPageCopy } from '@/lib/ui-copy'
import { labelFor } from '@/lib/ui-copy/label'
import { reviewTaxHistory } from '../../actions'
import { EMPTY_VALUE } from '@/lib/format'

export const dynamic = 'force-dynamic'
// A detail page under the By payment date tab names itself, as
// /realized/cross-border does: under the tab's name every open record would
// read like the tab it came from, and like each other.
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params
  const copy = getPageCopy('taxHistory', await getLanguage())
  const detail = getTaxRecordDetail(readTaxHistory(), id)
  if (!detail) return { title: copy.recordTitle }
  return { title: `${copy.recordTitle} · ${labelFor(copy.authorities, detail.obligation.authority)} ${detail.obligation.taxYear}` }
}

export default async function TaxRecordPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { id } = await params,
    search = await searchParams,
    language = await getLanguage(),
    copy = getPageCopy('taxHistory', language),
    filingStates = getPageCopy('annualTaxSummary', language).filingStates
  const store = readTaxHistory(),
    detail = getTaxRecordDetail(store, id)
  if (!detail) notFound()
  const { obligation, row, allocations, events, versions, adjustments, auditChanges } = detail
  const evidenceIds = new Set(detail.evidenceIds)
  const roots = { records: config.finance.recordsDir, tax: config.finance.taxDir }
  const recordKind = (kind: string) => labelFor(copy.recordKinds, kind)
  const fields = (kind: string, itemId: string) => (
    <>
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="id" value={itemId} />
      <input type="hidden" name="recordId" value={id} />
      <input type="hidden" name="expectedRevision" value={store.revision} />
    </>
  )
  const reason = () => (
    <LabeledControl label={copy.reason}>
      <Input required name="reason" maxLength={2000} />
    </LabeledControl>
  )
  return (
    <>
      <PageHeader
        parent="/taxes/history"
        language={language}
        {...taxRecordHeading(copy)}
        subtitle={`${labelFor(copy.authorities, obligation.authority)} · ${obligation.taxYear} · ${obligation.taxUnitId}`}
        autoRefresh={false}
      />
      {typeof search.error === 'string' && <FormError messages={[search.error]} />}
      <p className="my-4 text-body text-ink-2">
        {copy.revision}: {store.revision} · {row.status === 'confirmed' ? copy.confirmed : copy.provisional}
      </p>
      {!config.finance.stateWritable && <p className="mb-4 text-body">{copy.readOnly}</p>}
      <Card title={copy.basis}>
        <Columns columns="sm-3" gap={3} as="dl" className="p-4 text-body">
          <div>
            <dt className="text-ink-2">{copy.reported}</dt>
            <dd className="tabular-nums">
              {row.liabilityMinor == null
                ? copy.none
                : formatMoney({ currency: row.currency, minor: row.liabilityMinor })}
            </dd>
          </div>
          <div>
            <dt className="text-ink-2">{copy.settled}</dt>
            <dd>
              <RecordedSettlementPrincipal language={language} currency={row.currency} minor={row.principalSettledMinor} />
            </dd>
          </div>
          <div>
            <dt className="text-ink-2">{copy.outstanding}</dt>
            <dd className="tabular-nums">
              {row.outstandingMinor == null
                ? copy.none
                : formatMoney({ currency: row.currency, minor: row.outstandingMinor })}
            </dd>
          </div>
        </Columns>
        {row.issues.length > 0 && (
          <ul className="px-4 pb-4 text-body text-ink-2">
            {row.issues.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        )}
        {config.finance.stateWritable && row.candidates.length > 0 && (
          <form action={reviewTaxHistory} className="grid gap-3 border-t border-line p-4">
            {fields('select-basis', id)}
            <LabeledControl label={copy.versions}>
              <Select
                name="basis"
                required
                defaultValue={
                  obligation.effectiveBasis
                    ? `${obligation.effectiveBasis.kind}:${obligation.effectiveBasis.id}`
                    : undefined
                }
              >
                {row.candidates.map((candidate) => (
                  <option key={`${candidate.kind}:${candidate.id}`} value={`${candidate.kind}:${candidate.id}`}>
                    {recordKind(candidate.kind)} · {candidate.id} · {formatMoney(candidate.liability)}
                  </option>
                ))}
              </Select>
            </LabeledControl>
            {reason()}
            <SubmitButton size="md" className="justify-self-start">
              {copy.selectBasis}
            </SubmitButton>
          </form>
        )}
      </Card>
      <ReturnReportedAmounts rows={getReturnReportedAmounts(store, id, true)} obligationId={id} currency={row.currency} language={language} />
      <Card title={copy.versions} spacing="above">
        <p className="p-4 text-body">
          {copy.basis}:{' '}
          {obligation.effectiveBasis
            ? `${recordKind(obligation.effectiveBasis.kind)} · ${obligation.effectiveBasis.id} · ${copy.version} ${obligation.effectiveBasis.recordRevision}`
            : copy.none}
        </p>
        <Table scroll minWidth="48rem">
          <caption className="sr-only">{copy.versions}</caption>
          <Thead>
            {[
              copy.kind,
              copy.version,
              copy.filingStatus,
              copy.supersedes,
              copy.date,
              copy.reported,
              copy.evidence,
            ].map((label) => (
              <Th key={label} scope="col" density="spacious">
                {label}
              </Th>
            ))}
          </Thead>
          <Tbody>
            {versions.map((version) => (
              <Tr key={`${version.kind}:${version.id}`} id={`version-${version.id}`} hover={false}>
                <Td density="spacious">
                  {recordKind(version.kind)} · {version.id}
                  {version.deleted ? ` · ${copy.archived}` : ''}
                </Td>
                <Td density="spacious">{version.recordRevision}</Td>
                <Td density="spacious">
                  {labelFor(filingStates, version.status)}
                  {version.statusDate ? ` · ${version.statusDate}` : ''}
                </Td>
                <Td density="spacious">{version.supersedesId ?? EMPTY_VALUE}</Td>
                <Td density="spacious">{version.date ?? copy.none}</Td>
                <Td density="spacious" className="whitespace-nowrap tabular-nums">
                  {formatMoney(version.liability)}
                </Td>
                <Td density="spacious">{version.evidenceIds.join(' · ') || copy.none}</Td>
              </Tr>
            ))}
          </Tbody>
        </Table>
      </Card>
      <Card title={copy.adjustments} spacing="above">
        <p className="p-4 text-body">
          {copy.adjustments}: {formatMoney({ currency: row.currency, minor: row.adjustmentMinor })}
        </p>
        <ul className="divide-y divide-line">
          {adjustments.map((adjustment) => (
            <li key={adjustment.id} className="p-4 text-body">
              {adjustment.id} · {adjustment.effectiveDate} · {formatMoney(adjustment.amount)}
              {adjustment.deleted ? ` · ${copy.archived}` : ''}
              <div className="text-caption text-ink-2">
                {copy.evidence}: {adjustment.evidenceIds.join(' · ') || copy.none}
              </div>
            </li>
          ))}
        </ul>
      </Card>
      <Card title={copy.events} spacing="above">
        <ul className="divide-y divide-line">
          {allocations.map((allocation) => {
            const event = events.find((item) => item.id === allocation.eventId)!
            return (
              <li key={allocation.id} className="p-4">
                <p className="text-body">
                  {labelFor(copy.eventKinds, event.kind)} · {event.date ?? copy.none} ·{' '}
                  {formatMoney({ currency: event.currency, minor: allocation.principal })}
                </p>
                <p className="mt-1 text-caption text-ink-2">
                  {copy.interest}: {formatMoney({ currency: event.currency, minor: allocation.interest })} ·{' '}
                  {copy.penalty}: {formatMoney({ currency: event.currency, minor: allocation.penalty })} ·{' '}
                  {event.review === 'authority-confirmed'
                    ? copy.authorityConfirmed
                    : event.review === 'evidenced'
                      ? copy.evidenced
                      : copy.unreviewed}
                </p>
                {config.finance.stateWritable && (
                  <form action={reviewTaxHistory} className="mt-3 grid gap-3">
                    {fields('review-event', event.id)}
                    <LabeledControl label={copy.review}>
                      <Select name="review" defaultValue="evidenced">
                        <option value="evidenced">{copy.evidenced}</option>
                        <option value="unreviewed">{copy.unreviewed}</option>
                      </Select>
                    </LabeledControl>
                    {reason()}
                    <SubmitButton size="md" className="justify-self-start">
                      {copy.save}
                    </SubmitButton>
                  </form>
                )}
              </li>
            )
          })}
        </ul>
      </Card>
      <Card title={copy.evidence} spacing="above">
        <p className="p-4 text-body text-ink-2">{copy.evidenceNote}</p>
        <ul className="divide-y divide-line">
          {[...evidenceIds].map((evidenceId) => {
            const evidence = live(store.evidence).find((item) => item.id === evidenceId)
            if (!evidence)
              return (
                <li key={evidenceId} id={`evidence-${evidenceId}`} className="p-4">
                  {evidenceId}: {copy.none}
                </li>
              )
            let available = false,
              status = ''
            if (config.finance.mode === 'sample') status = copy.syntheticEvidence
            else
              try {
                resolveTaxEvidence(evidence, roots)
                available = true
              } catch (error) {
                status = error instanceof Error ? error.message : copy.none
              }
            const index =
              search.findEvidence === evidenceId && !available && config.finance.mode === 'private'
                ? indexEvidenceRoot(roots[evidence.root], evidence.sha256)
                : null
            return (
              <li key={evidenceId} id={`evidence-${evidenceId}`} className="p-4">
                <p className="break-all text-body">
                  {evidenceId} · {evidence.relativePath}
                </p>
                {available ? (
                  <TaxEvidenceLink language={language} evidenceId={evidenceId} />
                ) : (
                  <p className="mt-2 text-body text-ink-2">{status}</p>
                )}
                {!available && config.finance.mode === 'private' && (
                  <div className="mt-2">
                    <TextLink variant="inline" href={`?findEvidence=${encodeURIComponent(evidenceId)}`}>
                      {copy.findMoved}
                    </TextLink>
                  </div>
                )}
                {index && !index.complete && <p className="mt-2 text-body">{copy.partialIndex}</p>}
                {config.finance.stateWritable &&
                  index?.candidates.map((candidate) => (
                    <form key={candidate} action={reviewTaxHistory} className="mt-3 grid gap-3">
                      {fields('relink-evidence', evidenceId)}
                      <input type="hidden" name="relativePath" value={candidate} />
                      <p className="break-all text-body">{candidate}</p>
                      {reason()}
                      <SubmitButton size="md" className="justify-self-start">
                        {copy.relink}
                      </SubmitButton>
                    </form>
                  ))}
              </li>
            )
          })}
        </ul>
      </Card>
      <Card title={copy.changes} spacing="above">
        <ul className="divide-y divide-line">
          {auditChanges.map((change) => (
            <li key={change.id} className="p-4 text-body">
              {change.changedAt} · {copy.revision} {change.storeRevision} · {change.reason}
            </li>
          ))}
        </ul>
      </Card>
    </>
  )
}
