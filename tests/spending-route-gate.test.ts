import assert from 'node:assert/strict'
import test from 'node:test'
import { NextRequest } from 'next/server'
import { config, middleware, publicOrigin, SPENDING_DISABLED_PATH } from '../middleware'

const request = (path: string) => new NextRequest(`http://127.0.0.1:3143${path}`)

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

const disabled = { NODE_ENV: 'development', SPENDING_PILOT_DB: undefined }
const enabled = { NODE_ENV: 'development', SPENDING_PILOT_DB: '/tmp/spending.sqlite' }

test('the middleware runs only on the spending routes, the old tab and the intake tab, in the node runtime', () => {
  assert.deepEqual(config.matcher, ['/spending', '/spending/:path*', '/cash-flow/spending', '/accounts/spending-intake'])
  assert.equal(config.runtime, 'nodejs')
})

test('a disabled spending pilot rewrites every spending route, old ones included, to an unmatched path', () => {
  for (const path of ['/spending', '/spending/transactions?month=2026-03', '/spending/review', '/cash-flow/spending?view=review', '/accounts/spending-intake']) {
    const response = withEnv(disabled, () => middleware(request(path)))
    const rewrite = response.headers.get('x-middleware-rewrite')
    assert.ok(rewrite, `expected a rewrite for ${path}`)
    assert.equal(new URL(rewrite).pathname, SPENDING_DISABLED_PATH, path)
  }
})

test('an enabled spending pilot passes the current routes through unchanged', () => {
  for (const path of ['/spending?period=24', '/spending/transactions?month=2026-03', '/spending/review']) {
    const response = withEnv(enabled, () => middleware(request(path)))
    assert.equal(response.headers.get('x-middleware-rewrite'), null, path)
    assert.equal(response.headers.get('x-middleware-next'), '1', path)
  }
})

test('an enabled spending pilot answers an old link with a 307 to its new route', () => {
  const location = (path: string, host = '127.0.0.1:3143', headers: Record<string, string> = {}) => {
    const response = withEnv(enabled, () => middleware(new NextRequest(`https://${host}${path}`, { headers: { host, ...headers } })))
    assert.equal(response.status, 307, path)
    return new URL(response.headers.get('location')!)
  }
  const moved = location('/cash-flow/spending?view=review&period=12')
  assert.equal(moved.pathname + moved.search, '/spending/review?period=12')
  const old = location('/spending?view=transactions&month=2026-03')
  assert.equal(old.pathname + old.search, '/spending/transactions?month=2026-03')
  // The browser's host, not the loopback listener's.
  assert.equal(location('/cash-flow/spending', 'finance.jackpark.me').origin, 'https://finance.jackpark.me')
})

// next start on 127.0.0.1 builds request.url from the listener, whatever Host the gateway sends.
test('a redirect goes to the host and scheme the gateway forwards, not to the loopback listener', () => {
  const behindGateway = (headers: Record<string, string>) => new NextRequest('https://localhost:3101/cash-flow/spending?period=24', { headers })
  assert.equal(publicOrigin(behindGateway({ host: 'finance.jackpark.me', 'x-forwarded-proto': 'https' })), 'https://finance.jackpark.me')
  assert.equal(publicOrigin(behindGateway({ host: '127.0.0.1:3101', 'x-forwarded-host': 'finance.jackpark.me', 'x-forwarded-proto': 'https' })), 'https://finance.jackpark.me')
  assert.equal(publicOrigin(behindGateway({ host: '127.0.0.1:3391', 'x-forwarded-proto': 'http' })), 'http://127.0.0.1:3391')
  // A Host that is not a plain host name falls back to the request's own origin.
  assert.equal(publicOrigin(behindGateway({ host: 'evil.example/path' })), 'https://localhost:3101')
  const response = withEnv(enabled, () => middleware(behindGateway({ host: 'finance.jackpark.me', 'x-forwarded-proto': 'https' })))
  assert.equal(response.headers.get('location'), 'https://finance.jackpark.me/spending?period=24')
})
