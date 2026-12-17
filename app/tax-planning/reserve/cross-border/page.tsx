import { CrossBorderSaleTax } from '@/components/CrossBorderSaleTax'
import { EstimateSegments } from '@/components/EstimateSegments'
import { PageHeader } from '@/components/PageHeader'
import { PageTabs } from '@/components/PageTabs'
import { SectionHeading } from '@/components/ui'
import { getLanguage } from '@/lib/i18n-server'
import { routeName, routeSection } from '@/lib/page-names'
import { taxPlanning } from '@/lib/ui-copy/pages/taxPlanning'
import { crossBorderSaleTax } from '@/lib/ui-copy/pages/crossBorderSaleTax'

export async function generateMetadata() {
  const language = await getLanguage()
  return { title: `${taxPlanning[language].estimateSegments.both} · ${routeName('/tax-planning/reserve', language)}` }
}

export default async function CrossBorderSaleTaxPage() {
  const language = await getLanguage()
  const copy = crossBorderSaleTax[language]
  return <>
    <PageHeader
      eyebrow={routeSection('/tax-planning/reserve', language)}
      title={taxPlanning[language].page.title}
      emphasis={taxPlanning[language].page.emphasis}
      subtitle={copy.subtitle}
      autoRefresh={false}
    />
    <PageTabs page="/tax-planning" current="/tax-planning/reserve" language={language} />
    <EstimateSegments current="both" language={language} />
    <SectionHeading spacing="mb-2">{copy.title}</SectionHeading>
    <CrossBorderSaleTax language={language} />
  </>
}
