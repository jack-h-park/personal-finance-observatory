/**
 * The read-only CLI commands as a stateless MCP endpoint: JSON-RPC 2.0 over a
 * single POST, gated by a bearer token. No sessions, no streaming, no
 * resources; the four methods below are the whole protocol surface. Tool
 * semantics live in lib/mcp/tools.ts.
 *
 * FINANCE_MCP_TOKEN is read on every request, so unsetting it (or leaving it
 * shorter than 32 characters) turns the endpoint into a 404 for every method.
 */
import { timingSafeEqual } from 'node:crypto'
import { EXIT } from '@/lib/cli/common'
import { callTool, findCommand, SERVER_INFO, tools } from '@/lib/mcp/tools'

export const dynamic = 'force-dynamic'

const MIN_TOKEN_LENGTH = 32
const SUPPORTED_PROTOCOL_VERSIONS = ['2025-03-26', '2025-06-18']
const LATEST_PROTOCOL_VERSION = '2025-06-18'
const INSTRUCTIONS =
  'Read-only tools over the Personal Finance Observatory CLI; every result carries provenance and is not advice. See docs/operations/mcp.md.'

type RpcId = string | number | null

let warnedShortToken = false

function configuredToken(): string | null {
  const token = process.env.FINANCE_MCP_TOKEN
  if (!token) return null
  if (token.length < MIN_TOKEN_LENGTH) {
    if (!warnedShortToken) {
      warnedShortToken = true
      console.warn('[mcp] FINANCE_MCP_TOKEN is shorter than 32 characters; the endpoint stays disabled')
    }
    return null
  }
  return token
}

function authorized(request: Request, token: string): boolean {
  const match = /^Bearer\s+(.+)$/i.exec(request.headers.get('authorization') ?? '')
  if (!match) return false
  const given = Buffer.from(match[1])
  const expected = Buffer.from(token)
  return given.length === expected.length && timingSafeEqual(given, expected)
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}

function empty(status: number, headers: Record<string, string> = {}): Response {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store', ...headers } })
}

function rpcError(id: RpcId, code: number, message: string) {
  return { jsonrpc: '2.0', id, error: { code, message } }
}

function rpcResult(id: RpcId, result: unknown) {
  return { jsonrpc: '2.0', id, result }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A tool name safe to put in a log line or an error message. */
function sanitizeName(name: string): string {
  return name.replace(/[^A-Za-z0-9_:-]/g, '?').slice(0, 64)
}

function errorWord(code: number): string {
  if (code === EXIT.usage) return 'usage'
  if (code === EXIT.refreshInProgress) return 'refresh-in-progress'
  return 'error'
}

function logCall(name: string, start: number, error: string | null) {
  const ms = Math.round(performance.now() - start)
  console.log(`[mcp] tool=${name} ms=${ms} ok=${error === null}${error === null ? '' : ` error=${error}`}`)
}

function handleToolCall(id: RpcId, params: unknown) {
  if (!isObject(params) || typeof params.name !== 'string') return rpcError(id, -32602, 'invalid params')
  const name = sanitizeName(params.name)
  const start = performance.now()
  const command = findCommand(params.name)
  if (!command) {
    logCall(name, start, 'unknown-tool')
    return rpcError(id, -32602, `unknown tool: ${name}`)
  }
  let outcome: ReturnType<typeof callTool>
  try {
    outcome = callTool(command, params.arguments)
  } catch (error) {
    logCall(name, start, 'internal')
    throw error
  }
  logCall(name, start, outcome.code === EXIT.ok ? null : errorWord(outcome.code))
  return rpcResult(id, outcome.result)
}

function dispatch(id: RpcId, method: string, params: unknown) {
  switch (method) {
    case 'initialize': {
      const requested = isObject(params) ? params.protocolVersion : undefined
      const protocolVersion =
        typeof requested === 'string' && SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : LATEST_PROTOCOL_VERSION
      return rpcResult(id, { protocolVersion, capabilities: { tools: {} }, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS })
    }
    case 'ping':
      return rpcResult(id, {})
    case 'tools/list':
      return rpcResult(id, { tools })
    case 'tools/call':
      return handleToolCall(id, params)
    default:
      return rpcError(id, -32601, 'method not found')
  }
}

export async function POST(request: Request): Promise<Response> {
  const token = configuredToken()
  if (token === null) return empty(404)
  if (!authorized(request, token)) return empty(401, { 'WWW-Authenticate': 'Bearer' })

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return json(400, rpcError(null, -32700, 'parse error'))
  }
  if (!isObject(body) || body.jsonrpc !== '2.0' || typeof body.method !== 'string') {
    return json(400, rpcError(null, -32600, 'invalid request'))
  }
  if (body.id === undefined || body.id === null) return empty(202)

  const id = body.id as RpcId
  // A command result that cannot be serialized (inside callTool or here) is a
  // JSON-RPC internal error with no detail, never an escaped 500.
  try {
    return json(200, dispatch(id, body.method, body.params))
  } catch {
    return json(200, rpcError(id, -32603, 'internal error'))
  }
}

export async function GET(): Promise<Response> {
  if (configuredToken() === null) return empty(404)
  return empty(405, { Allow: 'POST' })
}

export { GET as PUT, GET as DELETE, GET as PATCH, GET as OPTIONS }
