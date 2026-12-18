import { strict as assert } from 'node:assert'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

/**
 * /accounts/connections draws its coverage matrix with tokens and the shared table
 * cells; the CSS module that used to style it is gone. The page reads the
 * connection scope from the state directory and the language from the
 * request, so these are source assertions rather than a render.
 */
const PAGE = 'app/accounts/connections/page.tsx'
const source = readFileSync(new URL(`../${PAGE}`, import.meta.url), 'utf8')

/** The string literal a `Record<ConnectionStatus, string>` map gives `key`. */
const mapValue = (map: string, key: string) => {
  const body = source.match(new RegExp(`const ${map}: Record<ConnectionStatus, string> = \\{([^}]*)\\}`))?.[1]
  assert.ok(body, `${map} is missing`)
  return body.match(new RegExp(`\\b${key}: '([^']*)'`))?.[1]
}

test('the coverage matrix imports no CSS module', () => {
  assert.ok(!/module\.css/.test(source), `${PAGE} still imports a CSS module`)
  assert.ok(!existsSync(new URL('../app/accounts/connections/coverage.module.css', import.meta.url)))
})

test('a shadow cell takes the info tint and info text', () => {
  assert.equal(mapValue('STATUS_FILL', 'shadow'), 'bg-info/[0.07]')
  assert.equal(mapValue('STATUS_TEXT', 'shadow'), 'text-info-text')
})

test('a required cell takes the warning tint and warning text', () => {
  assert.equal(mapValue('STATUS_FILL', 'required'), 'bg-warning/[0.07]')
  assert.equal(mapValue('STATUS_TEXT', 'required'), 'text-warning')
})

test('the cells read both maps, and the header row aligns left on a sunken band', () => {
  assert.match(source, /STATUS_FILL\[status\]/)
  assert.match(source, /STATUS_TEXT\[status\]/)
  assert.match(source, /<thead className="bg-sunken">\s*<tr className="text-left">/)
  assert.match(source, /data-coverage=\{status\}/)
})
