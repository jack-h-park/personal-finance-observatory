import { getChildTax } from '@/lib/adapters/child-tax'
import { CHILD_TAX_FILES, childTaxFile, type ChildTaxFile } from '@/lib/child-tax-export'
import { EXPORT_HEADERS } from '@/lib/tax-export-request'

export const dynamic = 'force-dynamic'

/** One preparer file for one child and year: `?child=<n>&year=<yyyy>&file=<name>`, the child by its place on the page. */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams
  const year = Number(params.get('year'))
  const file = params.get('file') as ChildTaxFile
  const index = Number(params.get('child'))
  const { children, years } = getChildTax(Number.isInteger(year) ? year : 0)
  const child = Number.isInteger(index) ? children[index - 1] : undefined
  if (!child || !years.includes(year) || !CHILD_TAX_FILES.includes(file)) return new Response('Not found', { status: 404, headers: EXPORT_HEADERS })
  const notes = file === 'notes'
  return new Response(childTaxFile(child, file), {
    headers: {
      ...EXPORT_HEADERS,
      'content-type': `${notes ? 'text/plain' : 'text/csv'}; charset=utf-8`,
      'content-disposition': `attachment; filename="child-${index}-tax-${year}-${file}.${notes ? 'txt' : 'csv'}"`,
    },
  })
}
