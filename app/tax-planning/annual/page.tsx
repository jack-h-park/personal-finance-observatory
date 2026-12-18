import { PageHeader } from '@/components/PageHeader'
import { PageTabs } from '@/components/PageTabs'
import { HypotheticalTaxPlanning } from '@/components/HypotheticalTaxPlanning'
import { SectionHeading } from '@/components/ui'
import { getLanguage } from '@/lib/i18n-server'
import { getPageCopy } from '@/lib/ui-copy'
import { routeMetadata, routeSection } from '@/lib/page-names'

export const dynamic = 'force-dynamic'
export const generateMetadata = routeMetadata('/tax-planning/annual')

export default async function AnnualPlanningPage({ searchParams }: {
  searchParams: Promise<{ example?: string | string[] }>
}) {
  const language = await getLanguage()
  const copy = getPageCopy('hypotheticalTax', language)
  const planning = getPageCopy('taxPlanning', language)
  const params = await searchParams
  return <>
    <PageHeader
      eyebrow={routeSection('/tax-planning/annual', language)}
      title={planning.page.title}
      emphasis={planning.page.emphasis}
      subtitle={copy.subtitle}
      autoRefresh={false}
    />
    <PageTabs page="/tax-planning" current="/tax-planning/annual" language={language} />
    <SectionHeading spacing="mb-2">{copy.title}</SectionHeading>
    <HypotheticalTaxPlanning selection={params.example === undefined ? 'us-ordinary' : params.example} language={language} />
  </>
}
