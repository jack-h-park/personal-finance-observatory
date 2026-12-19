import { PageHeader } from '@/components/PageHeader'
import { PageTabs } from '@/components/PageTabs'
import { SubmitButton } from '@/components/SubmitButton'
import { Card, FormError, Note } from '@/components/ui'
import { Field } from '@/components/form'
import { Columns } from '@/components/layout'
import { fmtNumber } from '@/lib/format'
import {
  FIELD_LIMITS,
  getHousingSettingsState,
  HOUSING_SETTINGS_GROUPS,
  type HousingSettings,
  type HousingSettingsErrorCode,
} from '@/lib/housing/settings'
import { getLanguage } from '@/lib/i18n-server'
import { routeMetadata } from '@/lib/page-names'
import { getPageCopy } from '@/lib/ui-copy'
import { resetHousingSettingsAction, saveHousingSettingsAction } from './actions'

export const dynamic = 'force-dynamic'
export const generateMetadata = routeMetadata('/housing/settings')

type Params = { saved?: string; reset?: string; error?: string; code?: string | string[] }

const CODES: readonly HousingSettingsErrorCode[] = ['not_a_number', 'out_of_range', 'write_failed']
/** Won amounts take commas, so they are text boxes; the pattern is text by nature. */
const TEXT_FIELDS = new Set<keyof HousingSettings>(['loanKrw', 'taxableBaseKrw', 'expectedSpendKrw', 'incentivePattern'])

export default async function HousingSettingsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams
  const language = await getLanguage()
  const copy = getPageCopy('housingSettings', language)
  const settingsCopy = getPageCopy('settings', language)
  const state = getHousingSettingsState()
  const { settings } = state
  const codes = (params.code === undefined ? [] : Array.isArray(params.code) ? params.code : [params.code]).map((entry) => entry.split(':')[0])
  const messages = [...new Set(codes.filter((code): code is HousingSettingsErrorCode => (CODES as readonly string[]).includes(code)))].map((code) => copy.errors[code])

  const value = (name: keyof HousingSettings) => {
    const current = settings[name]
    return typeof current === 'number' && TEXT_FIELDS.has(name) ? fmtNumber(current) : current
  }
  const hint = (name: keyof HousingSettings) => {
    const text = copy.fields[name].hint
    if (name === 'incentivePattern') return text
    const { min, max } = FIELD_LIMITS[name]
    return `${text} ${copy.range(fmtNumber(min), fmtNumber(max))}`
  }

  return (
    <>
      <PageHeader
        route="/housing/settings" language={language}
        title={settingsCopy.title}
        emphasis={settingsCopy.emphasis}
        subtitle={copy.subtitle}
        status={params.saved ? { severity: 'ok', label: copy.saved } : params.reset ? { severity: 'ok', label: copy.resetDone } : undefined}
        autoRefresh={false}
      />
      <PageTabs page="/tax-settings" current="/housing/settings" language={language} />

      {params.error && (
        <>
          <FormError title={copy.errorsTitle} messages={messages} />
          <Note size="caption" spacing="below-4">{copy.errorsNote}</Note>
        </>
      )}
      {state.error && <Note tone="warning" spacing="below-4">{copy.unreadable(state.error)}</Note>}

      <form action={saveHousingSettingsAction} className="space-y-5">
        {HOUSING_SETTINGS_GROUPS.map((group) => (
          <Card key={group.key} title={copy.groups[group.key]}>
            <Columns columns="sm-2" gap={4}>
              {group.fields.map((name) => (
                <Field
                  key={name}
                  label={copy.fields[name].label}
                  name={name}
                  type={TEXT_FIELDS.has(name) ? 'text' : 'number'}
                  defaultValue={value(name)}
                  suffix={copy.fields[name].unit || undefined}
                  hint={hint(name)}
                />
              ))}
            </Columns>
          </Card>
        ))}
        <div className="flex flex-wrap items-center gap-3">
          <SubmitButton>{copy.save}</SubmitButton>
          <Note>{state.custom ? copy.custom : copy.standard}</Note>
        </div>
      </form>
      <form action={resetHousingSettingsAction} className="mt-4 flex flex-wrap items-center gap-3 border-t border-line-subtle pt-4">
        <SubmitButton variant="ghost">{copy.reset}</SubmitButton>
      </form>
    </>
  )
}
