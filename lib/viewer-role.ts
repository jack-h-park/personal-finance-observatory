/**
 * Who is looking, as the gateway in front of a private deployment reports it.
 *
 * The gateway sets `X-Studio-Role` after its own access check and replaces any
 * value a client sent. It also refuses every request but GET and HEAD from a
 * trusted viewer, so this value only decides what the page offers. It is not
 * an authorization check, and nothing here may be used as one.
 */
export const VIEWER_ROLE_HEADER = 'x-studio-role'

/** Whether the page should offer no changes. Without a gateway (local, sample) it offers them all. */
export function isReadOnlyViewer(headers: Pick<Headers, 'get'>): boolean {
  const role = headers.get(VIEWER_ROLE_HEADER)
  return role !== null && role !== 'owner'
}
