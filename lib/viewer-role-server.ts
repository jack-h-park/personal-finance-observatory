import { headers } from 'next/headers'
import { mayChange, viewerFrom, type TrustedChange } from '@/lib/viewer-role'

/**
 * The first line of every server action. The page already turns off a button its viewer may not
 * use, so this throws only for a request the page did not offer.
 */
export async function assertMayChange(change?: TrustedChange): Promise<void> {
  if (!mayChange(viewerFrom(await headers()), change)) throw new Error('This account may not make this change')
}
