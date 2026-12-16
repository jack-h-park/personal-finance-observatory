/**
 * Report what breaks at phone width: pages that scroll sideways, and standalone
 * controls smaller than a fingertip.
 *
 *   node scripts/mobile-audit.mjs --base http://127.0.0.1:3143 [--theme light|dark|both]
 *
 * Every route runs in light and dark unless `--theme` picks one; the routes come
 * from scripts/ui-routes.mjs.
 *
 * Two things it deliberately does not flag. Links inside table rows and sort
 * headers are inline targets, which WCAG 2.2 SC 2.5.8 exempts, and giving them
 * a 24px box would change the row height of every dense table in the app. And
 * content inside an `overflow-x-auto` container is meant to be wider than the
 * screen — that is a table you scroll, not a page that leaks.
 *
 * Point it at a sample-data server, never at real holdings.
 */
import { UI_ROUTES, parseThemes, themeContextOptions, themeCookie } from './ui-routes.mjs'

const MIN_TARGET = 24
// The overview is audited twice: once in the default all-assets view (no
// cookie), once in the stocks view, which drops the total-assets card.
const PASSES = [...UI_ROUTES.map((route) => ({ route, view: null })), { route: '/', view: 'stocks' }]

function arg(flag, fallback) {
  const i = process.argv.indexOf(flag)
  return i === -1 ? fallback : process.argv[i + 1]
}

const baseUrl = arg('--base', 'http://127.0.0.1:3120')
const themes = parseThemes(process.argv)
const { chromium } = await import('playwright')
const browser = await chromium.launch()
let problems = 0
const { hostname } = new URL(baseUrl)

for (const theme of themes) {
  // Not `isMobile`: that context reports window.scrollX as 0 even on a page that
  // really does scroll sideways, which hides exactly what this looks for.
  const context = await browser.newContext({
    viewport: { width: 375, height: 812 },
    reducedMotion: 'reduce',
    ...themeContextOptions(theme),
  })
  const page = await context.newPage()

  for (const { route: path, view } of PASSES) {
    const route = `${view ? `${path} (${view} assets)` : path} [${theme}]`
    try {
      await context.clearCookies({ name: 'stock-observatory-asset-view' })
      await context.addCookies([themeCookie(theme, hostname)])
      if (view) await context.addCookies([{ name: 'stock-observatory-asset-view', value: view, domain: hostname, path: '/' }])
      await page.goto(`${baseUrl}${path}`, { waitUntil: 'networkidle', timeout: 45_000 })
      await page.waitForTimeout(500)
      const found = await page.evaluate((min) => {
        const de = document.documentElement
        const inline = (el) => el.closest('td, th, p, li')
        const small = []
        for (const el of document.querySelectorAll('a, button, select, summary')) {
          const r = el.getBoundingClientRect()
          if (r.width === 0 || r.height === 0 || inline(el)) continue
          if (r.width < min || r.height < min) {
            small.push(`${el.tagName.toLowerCase()} ${Math.round(r.width)}×${Math.round(r.height)} "${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 28)}"`)
          }
        }
        return { overflow: de.scrollWidth - de.clientWidth, small: [...new Set(small)] }
      }, MIN_TARGET)

      if (found.overflow > 0 || found.small.length) {
        problems += 1
        console.log(`\n${route}`)
        if (found.overflow > 0) console.log(`  scrolls sideways by ${found.overflow}px`)
        for (const s of found.small.slice(0, 6)) console.log(`  target under ${MIN_TARGET}px · ${s}`)
        if (found.small.length > 6) console.log(`  … and ${found.small.length - 6} more`)
      }
    } catch (error) {
      problems += 1
      console.error(`FAIL ${route}: ${error.message.split('\n')[0]}`)
    }
  }
  await context.close()
}

await browser.close()
console.log(`\n${problems} of ${PASSES.length * themes.length} route-themes with findings at 375px`)
process.exit(problems === 0 ? 0 : 1)
