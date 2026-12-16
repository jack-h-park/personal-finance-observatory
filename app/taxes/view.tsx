import { AnnualTaxSummary } from '@/components/AnnualTaxSummary'
import { EmptyCashHistory, RecordedSettlementPrincipal } from '@/components/TaxHistoryDisplay'
import { getAnnualTaxSummary } from '@/lib/application/annual-tax-summary'
import { PageHeader } from '@/components/PageHeader'
import { LabeledControl, Input, Select } from '@/components/form'
import { Button, Card, EmptyState, Table, Tbody, Td, TextLink, Th, Thead, Tr } from '@/components/ui'
import { config } from '@/config'
import { readTaxHistory } from '@/lib/adapters/tax-history-store'
import { getTaxHistoryView } from '@/lib/application/tax-history-query'
import { formatMoney } from '@/lib/domain/taxes/reconcile'
import { live } from '@/lib/domain/taxes/history'
import { getLanguage } from '@/lib/i18n-server'
import { getPageCopy } from '@/lib/ui-copy'
import { labelFor } from '@/lib/ui-copy/label'
import { routeSection } from '@/lib/page-names'
import { EMPTY_VALUE } from '@/lib/format'

export type TaxSearch = Record<string, string | string[] | undefined>
export async function TaxHistoryScreen({
  searchParams,
  cash = false,
}: {
  searchParams: Promise<TaxSearch>
  cash?: boolean
}) {
  const language = await getLanguage(),
    copy = getPageCopy('taxHistory', language),
    params = await searchParams
  const value = (key: string) => (typeof params[key] === 'string' ? (params[key] as string) : undefined)
  const store = readTaxHistory(),
    units = live(store.taxUnits).sort((a, b) => b.year - a.year || a.id.localeCompare(b.id))
  const unitId = value('unit') ?? units[0]?.id,
    selected = units.find((row) => row.id === unitId)
  let view: ReturnType<typeof getTaxHistoryView> | null = null,
    error = ''
  if (unitId)
    try {
      view = getTaxHistoryView(store, {
        taxUnitId: unitId,
        taxYear: value('year') ? Number(value('year')) : cash ? undefined : (selected?.year ?? units[0]?.year),
        authority: value('authority') || undefined,
        view: cash ? 'cash-date' : 'tax-year',
        cashDateFrom: value('from') || undefined,
        cashDateTo: value('to') || undefined,
      })
    } catch (caught) {
      error = caught instanceof Error ? caught.message : 'Invalid filters'
    }
  const annual = !cash && view ? getAnnualTaxSummary(store) : null
  const href = cash ? '/taxes/history' : '/taxes'
  return (
    <>
      <PageHeader
        eyebrow={routeSection(href, language)}
        title={cash ? copy.historyTitle : copy.title}
        subtitle={copy.subtitle}
        autoRefresh={false}
      />
      {config.finance.mode === 'sample' && <p className="mb-4 text-body text-ink-2">{copy.sample}</p>}
      <nav className="mb-4 flex flex-wrap gap-4" aria-label={copy.title}>
        <TextLink href="/taxes">{copy.yearView}</TextLink>
        <TextLink href="/taxes/history">{copy.cashView}</TextLink>
        <TextLink href="/tax-planning">{copy.planning}</TextLink>
      </nav>
      <p className="mb-4 text-caption text-ink-2">
        {copy.revision}: {store.revision} · {copy.scope}
      </p>
      {!config.finance.stateWritable && <p className="mb-4 text-body text-ink-2">{copy.readOnly}</p>}
      {units.length === 0 ? (
        <Card>
          <EmptyState hint={copy.importHint}>{copy.empty}</EmptyState>
        </Card>
      ) : (
        <>
          <form method="get" className="mb-5 flex flex-wrap items-end gap-3">
            <LabeledControl label={copy.taxUnit}>
              <Select name="unit" defaultValue={unitId}>
                <option value="__all__">{copy.allUnits}</option>
                {units.map((unit) => (
                  <option key={unit.id} value={unit.id}>
                    {unit.id} · {unit.year}
                  </option>
                ))}
              </Select>
            </LabeledControl>
            <LabeledControl label={copy.taxYear}>
              <Input
                name="year"
                type="number"
                min="1900"
                max="2200"
                defaultValue={value('year') ?? (cash ? '' : (selected?.year ?? units[0]?.year))}
                className="w-28"
              />
            </LabeledControl>
            <LabeledControl label={copy.authority}>
              <Input name="authority" defaultValue={value('authority')} className="w-40" />
            </LabeledControl>
            {cash && (
              <>
                <LabeledControl label={copy.from}>
                  <Input type="date" name="from" defaultValue={value('from')} />
                </LabeledControl>
                <LabeledControl label={copy.to}>
                  <Input type="date" name="to" defaultValue={value('to')} />
                </LabeledControl>
              </>
            )}
            <Button type="submit" size="md">
              {copy.apply}
            </Button>
          </form>
          {error && (
            <p role="alert" className="mb-4 text-body text-ink">
              {error}
            </p>
          )}
          {view && unitId && (
            <Card title={cash ? copy.cashView : copy.yearView}>
              {cash && view.cashEvents.length === 0 ? (
                <EmptyCashHistory language={language} unitId={unitId} year={value('year')} authority={value('authority')} />
              ) : (
                cash ? (
                  <Table scroll minWidth="42rem" label={copy.cashView}>
                    <caption className="sr-only">{copy.cashView}</caption>
                    <Thead>
                      {[copy.date, copy.posted, copy.kind, copy.principal, copy.interest, copy.penalty].map((label) => (
                        <Th key={label} scope="col" density="spacious">
                          {label}
                        </Th>
                      ))}
                    </Thead>
                    <Tbody>
                      {view.cashEvents.map((event) => (
                        <Tr key={event.id} hover={false}>
                          <Td density="spacious">{event.date ?? copy.none}</Td>
                          <Td density="spacious">{event.postingDate ?? EMPTY_VALUE}</Td>
                          <Td density="spacious">
                            {labelFor(copy.eventKinds, event.kind)}
                            <div className="text-caption text-ink-2">{event.taxUnitIds.join(' · ')}</div>
                          </Td>
                          {(['principal', 'interest', 'penalty'] as const).map((field) => (
                            <Td key={field} density="spacious" className="whitespace-nowrap tabular-nums">
                              {formatMoney({ currency: event.currency, minor: event[field] })}
                            </Td>
                          ))}
                        </Tr>
                      ))}
                    </Tbody>
                  </Table>
                ) : (
                  <Table scroll minWidth="46rem" label={copy.yearView}>
                    <caption className="sr-only">{copy.yearView}</caption>
                    <Thead>
                      {[copy.authority, copy.reported, copy.settled, copy.outstanding, copy.status].map((label) => (
                        <Th key={label} scope="col" density="spacious">
                          {label}
                        </Th>
                      ))}
                    </Thead>
                    <Tbody>
                      {view.obligations.map((row) => (
                        <Tr key={row.id} hover={false}>
                          <Td density="spacious">
                            <TextLink variant="inline" href={`/taxes/records/${encodeURIComponent(row.id)}`}>
                              {labelFor(copy.authorities, row.authority)} · {row.taxYear}
                            </TextLink>
                            <div className="text-caption text-ink-2">{row.taxUnitId}</div>
                          </Td>
                          <Td density="spacious" className="whitespace-nowrap tabular-nums">
                            {row.liabilityMinor == null
                              ? copy.none
                              : formatMoney({ currency: row.currency, minor: row.liabilityMinor })}
                          </Td>
                          <Td density="spacious">
                            <RecordedSettlementPrincipal language={language} currency={row.currency} minor={row.principalSettledMinor} />
                          </Td>
                          <Td density="spacious" className="whitespace-nowrap tabular-nums">
                            {row.outstandingMinor == null
                              ? copy.none
                              : formatMoney({ currency: row.currency, minor: row.outstandingMinor })}
                          </Td>
                          <Td density="spacious">{row.status === 'confirmed' ? copy.confirmed : copy.provisional}</Td>
                        </Tr>
                      ))}
                    </Tbody>
                  </Table>
                )
              )}
              {view.missingOccurrenceDates.length > 0 && <p className="p-4 text-body text-ink-2">{copy.missingDate}</p>}
            </Card>
          )}
        </>
      )}
      {!cash && view && annual ? <Card title={getPageCopy('annualTaxSummary', language).title} spacing="above">
        <div className="p-4"><AnnualTaxSummary language={language} summary={{
          ...annual, unallocatedEventCount: 0,
          years: annual.years.map(year => ({ ...year, rows: year.rows.filter(row => view!.obligations.some(item => item.id === row.id)) })).filter(year => year.rows.length > 0),
        }} /></div>
      </Card> : null}
      {view && view.unallocated.length > 0 && (
        <Card title={copy.unallocated} spacing="above">
          <p className="p-4 text-body text-ink-2">{copy.unallocatedNote}</p>
          <Table scroll minWidth="38rem" label={copy.unallocated}>
            <caption className="sr-only">{copy.unallocated}</caption>
            <Thead>
              {[copy.date, copy.kind, copy.principal, copy.interest, copy.penalty].map((label) => (
                <Th key={label} scope="col" density="spacious">
                  {label}
                </Th>
              ))}
            </Thead>
            <Tbody>
              {view.unallocated.map((event) => (
                <Tr key={event.eventId} hover={false}>
                  <Td density="spacious">{event.date ?? copy.none}</Td>
                  <Td density="spacious">
                    {labelFor(copy.eventKinds, event.kind)} · {event.eventId}
                  </Td>
                  {(['principal', 'interest', 'penalty'] as const).map((component) => (
                    <Td key={component} density="spacious" className="whitespace-nowrap tabular-nums">
                      {formatMoney({ currency: event.currency, minor: event[component] })}
                    </Td>
                  ))}
                </Tr>
              ))}
            </Tbody>
          </Table>
        </Card>
      )}
      <p className="mt-5 text-body text-ink-2">{copy.compare}</p>
    </>
  )
}
