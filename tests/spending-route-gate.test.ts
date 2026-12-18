import assert from 'node:assert/strict'
import test from 'node:test'
import { NextRequest } from 'next/server'
import { config, middleware, SPENDING_DISABLED_PATH } from '../middleware'

const request = () => new NextRequest('http://127.0.0.1:3143/cash-flow/spending?view=review')

function withEnv<T>(env: Record<string, string | undefined>, run: () => T): T {
  const saved = { ...process.env }
  try {
    for (const [key, value] of Object.entries(env)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    return run()
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]
    Object.assign(process.env, saved)
  }
}

test('the middleware runs only on the spending tab, in the node runtime', () => {
  assert.deepEqual(config.matcher, ['/cash-flow/spending'])
  assert.equal(config.runtime, 'nodejs')
})

test('a disabled spending pilot is rewritten to an unmatched path, which Next answers with 404', () => {
  const response = withEnv({ NODE_ENV: 'development', SPENDING_PILOT_DB: undefined }, () => middleware(request()))
  const rewrite = response.headers.get('x-middleware-rewrite')
  assert.ok(rewrite, 'expected a rewrite')
  assert.equal(new URL(rewrite).pathname, SPENDING_DISABLED_PATH)
})

test('an enabled spending pilot passes through to the page unchanged', () => {
  const response = withEnv({ NODE_ENV: 'development', SPENDING_PILOT_DB: '/tmp/spending.sqlite' }, () => middleware(request()))
  assert.equal(response.headers.get('x-middleware-rewrite'), null)
  assert.equal(response.headers.get('x-middleware-next'), '1')
})
