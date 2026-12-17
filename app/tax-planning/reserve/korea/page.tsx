import { KrOverseasStockTax } from '@/components/KrOverseasStockTax'
import { EstimateSegments } from '@/components/EstimateSegments'
import { PageHeader } from '@/components/PageHeader'
import { PageTabs } from '@/components/PageTabs'
import { SectionHeading } from '@/components/ui'
import { getLanguage } from '@/lib/i18n-server'
import { routeName, routeSection } from '@/lib/page-names'
import { taxPlanning } from '@/lib/ui-copy/pages/taxPlanning'
import { krOverseasStockTax } from '@/lib/ui-copy/pages/krOverseasStockTax'

export async function generateMetadata() {
  const language = await getLanguage()
  return { title: `${taxPlanning[language].estimateSegments.kr} · ${routeName('/tax-planning/reserve', language)}` }
}

export default async function KrOverseasStockTaxPage() {
  const language = await getLanguage()
  const copy = krOverseasStockTax[language]

  return <>
    <PageHeader
      eyebrow={routeSection('/tax-planning/reserve', language)}
      title={taxPlanning[language].page.title}
      emphasis={taxPlanning[language].page.emphasis}
      subtitle={copy.subtitle}
      autoRefresh={false}
    />
    <PageTabs page="/tax-planning" current="/tax-planning/reserve" language={language} />
    <EstimateSegments current="kr" language={language} />
    <SectionHeading spacing="mb-2">{copy.title}</SectionHeading>
    <KrOverseasStockTax language={language} />
  </>
}
