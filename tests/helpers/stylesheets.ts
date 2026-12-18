import { readFileSync } from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..', '..')

/** The one stylesheet app/layout.tsx imports; it @imports the rest (S5 ruling R5). */
export const STYLESHEET_ENTRY = 'styles/app.css'

/**
 * The stylesheets in the order the browser applies them: the `@import` list of
 * styles/app.css, as repo-relative paths. Everything lands in one chunk, so the
 * file order is the cascade order.
 */
export function stylesheetOrder(): string[] {
  const entry = readFileSync(path.join(ROOT, STYLESHEET_ENTRY), 'utf8')
  return [...entry.matchAll(/^@import '\.\/([\w.-]+\.css)';$/gm)].map((m) => `styles/${m[1]}`)
}
