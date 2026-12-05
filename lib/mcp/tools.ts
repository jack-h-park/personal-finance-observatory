/**
 * The read-only CLI commands as MCP tools. Everything here is derived from the
 * `commands` registry, so a command added there is a tool here, with the same
 * flags, the same checks and the same JSON envelope the CLI prints.
 */
import pkg from '@/package.json'
import { checkFlags, type Command, EXIT, type Execution, executeCommand, type FlagSpec, type ParsedFlags, SCHEMA_VERSION } from '@/lib/cli/common'
import { commands } from '@/lib/cli/commands'

export const SERVER_INFO = { name: 'personal-finance-observatory', version: pkg.version } as const

export const PROVENANCE_SENTENCE =
  'Results carry provenance (database, policy file, price and FX dates) and are estimates under the stated inputs, not advice.'

export type ToolProperty = { type: 'string' | 'boolean'; description: string; format?: 'date' }
export type ToolSchema = { type: 'object'; properties: Record<string, ToolProperty>; additionalProperties: false }
export type Tool = { name: string; description: string; inputSchema: ToolSchema }
export type ToolResult = { content: [{ type: 'text'; text: string }]; isError: boolean }

/** MCP tool names allow no `:`, so `tax:scenario` is `tax_scenario`. */
export function toolName(commandName: string): string {
  return commandName.replaceAll(':', '_')
}

/**
 * The flags a tool caller may pass: the command's own minus the CLI-only ones.
 * A fresh plain object of own keys, so checkFlags still refuses prototype keys.
 */
export function toolSpec(command: Command): FlagSpec {
  const spec: FlagSpec = {}
  for (const [flag, kind] of Object.entries(command.flags)) {
    if (!command.flagDocs?.[flag]?.cliOnly) spec[flag] = kind
  }
  return spec
}

export function buildTool(command: Command): Tool {
  const properties: Record<string, ToolProperty> = {}
  for (const [flag, type] of Object.entries(toolSpec(command))) {
    const doc = command.flagDocs?.[flag]
    properties[flag] = { type, description: doc?.description ?? flag, ...(doc?.format ? { format: doc.format } : {}) }
  }
  return {
    name: toolName(command.name),
    description: `${command.description ?? command.usage} ${PROVENANCE_SENTENCE}`,
    inputSchema: { type: 'object', properties, additionalProperties: false },
  }
}

export const tools: Tool[] = Object.values(commands).map(buildTool)

const commandsByToolName = new Map(Object.entries(commands).map(([name, command]) => [toolName(name), command]))

export function findCommand(name: string): Command | undefined {
  return commandsByToolName.get(name)
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function usageFailure(message: string): Execution {
  return { code: EXIT.usage, envelope: { ok: false, error: message, schemaVersion: SCHEMA_VERSION } }
}

function execute(command: Command, args: unknown): Execution {
  const input = args === undefined || args === null ? {} : args
  if (!isPlainObject(input)) return usageFailure('arguments must be an object')
  let flags: ParsedFlags
  try {
    flags = checkFlags(input as ParsedFlags, toolSpec(command))
  } catch (error) {
    return usageFailure((error as Error).message)
  }
  return executeCommand(command, flags)
}

/**
 * Run one tool call. The envelope is the CLI's, unaltered; a usage failure's
 * text also carries the command's usage line so the caller can correct itself.
 */
export function callTool(command: Command, args: unknown): { code: number; result: ToolResult } {
  const { code, envelope } = execute(command, args)
  const text = JSON.stringify(code === EXIT.usage ? { ...envelope, usage: command.usage } : envelope)
  return { code, result: { content: [{ type: 'text', text }], isError: !envelope.ok } }
}
