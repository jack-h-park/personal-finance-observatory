// The ledger tools as MCP over newline-delimited JSON-RPC. Hermes starts this as a process of its
// own: no port, no token. These tools are deliberately not in the CLI registry behind /mcp.
import pkg from '../../package.json'
import type { LedgerData } from './figures'
import { callTool, TOOLS } from './tools'

const SUPPORTED = ['2025-03-26', '2025-06-18']
const LATEST = '2025-06-18'

type RpcId = string | number | null

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const result = (id: RpcId, value: unknown) => JSON.stringify({ jsonrpc: '2.0', id, result: value })
const failure = (id: RpcId, code: number, message: string) => JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } })
const content = (text: string, isError: boolean) => ({ content: [{ type: 'text', text }], isError })

/** What the model has to send, so it can call again. */
function usage(name: string) {
  const keys = TOOLS.find(tool => tool.name === name)!.inputSchema.required
  return `Invalid arguments. ${name} takes exactly: ${keys.map(key => key === 'language' ? 'language (ko or en)' : key).join(', ')}.`
}

function call(id: RpcId, params: unknown, load: () => LedgerData) {
  if (!isObject(params) || !TOOLS.some(tool => tool.name === params.name)) return failure(id, -32602, 'unknown tool')
  try {
    return result(id, content(callTool(params.name as string, params.arguments, load()).answer, false))
  } catch (error) {
    // No detail: the text reaches a chat, and an exception can carry a path or a row.
    const invalid = (error as Error).message === 'invalid_arguments'
    return result(id, content(invalid ? usage(params.name as string) : 'The ledger could not be read.', true))
  }
}

/** The reply line for one request line, or null for a notification. */
export function handleMessage(line: string, load: () => LedgerData): string | null {
  let body: unknown
  try {
    body = JSON.parse(line)
  } catch {
    return failure(null, -32700, 'parse error')
  }
  if (!isObject(body) || body.jsonrpc !== '2.0' || typeof body.method !== 'string') return failure(null, -32600, 'invalid request')
  if (body.id === undefined || body.id === null) return null
  const id = body.id as RpcId
  switch (body.method) {
    case 'initialize': {
      const asked = isObject(body.params) ? body.params.protocolVersion : undefined
      const protocolVersion = typeof asked === 'string' && SUPPORTED.includes(asked) ? asked : LATEST
      return result(id, { protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'ledger', version: pkg.version } })
    }
    case 'ping':
      return result(id, {})
    case 'tools/list':
      return result(id, { tools: TOOLS })
    case 'tools/call':
      return call(id, body.params, load)
    default:
      return failure(id, -32601, 'method not found')
  }
}
