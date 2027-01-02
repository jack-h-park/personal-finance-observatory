/**
 * Who is looking, as the gateway in front of a private deployment reports it, and what they may
 * change here.
 *
 * The gateway sets `X-Studio-Role` after its own access check and replaces any value a client
 * sent. It lets a trusted viewer post only to the paths TRUSTED_CHANGES needs, but it cannot
 * tell one server action from another, so every action and route handler that writes also asks
 * `mayChange` (through lib/viewer-role-server.ts in a server action).
 *
 * No header means no gateway: a local or sample install, or a process on the host itself, since
 * the app listens on loopback only. That is the operator, who may change everything.
 */
export const VIEWER_ROLE_HEADER = 'x-studio-role'

/** What a trusted viewer may change. Everything not named here is the owner's. */
export const TRUSTED_CHANGES = ['spending-budget', 'spending-review', 'spending-category'] as const
export type TrustedChange = (typeof TRUSTED_CHANGES)[number]

/** `reader` is any role this app does not know: it may change nothing. */
export type Viewer = 'owner' | 'trusted' | 'reader'

export function viewerFrom(headers: Pick<Headers, 'get'>): Viewer {
  const role = headers.get(VIEWER_ROLE_HEADER)
  if (role === null || role === 'owner') return 'owner'
  return role === 'trusted' ? 'trusted' : 'reader'
}

/** Whether this viewer may make a change. Leave `change` out for one that is the owner's. */
export function mayChange(viewer: Viewer, change?: TrustedChange): boolean {
  return viewer === 'owner' || (viewer === 'trusted' && change !== undefined && TRUSTED_CHANGES.includes(change))
}
