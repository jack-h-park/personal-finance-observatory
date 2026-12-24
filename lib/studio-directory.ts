import type { StudioDirectory } from '@/components/studio-ui/studio-app-bar'
import { APP_NAME } from '@/lib/brand'
import { UI_COPY_BY_LANG } from '@/lib/ui-copy/common'

/**
 * The Studio app bar's list of apps. The gateway serves it on this app's own
 * host and the browser reads it at run time. It is not kept here: this
 * repository is public and the list names private apps.
 */
export const DIRECTORY_URL = '/service-directory.json'
export const OWN_SERVICE_ID = 'stock'

/** This app alone: what the bar shows until the gateway's list arrives. */
export const OWN_DIRECTORY: StudioDirectory = {
  version: 0,
  groups: {
    external: { en: UI_COPY_BY_LANG.en.common.appList.externalTools, ko: UI_COPY_BY_LANG.ko.common.appList.externalTools },
  },
  services: [{ id: OWN_SERVICE_ID, name: { en: APP_NAME, ko: APP_NAME }, url: '/', group: 'operations' }],
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const isNames = (value: unknown) => isRecord(value) && typeof value.en === 'string' && typeof value.ko === 'string'

function isDirectory(value: unknown): value is StudioDirectory {
  return isRecord(value)
    && isRecord(value.groups) && Object.values(value.groups).every(isNames)
    && Array.isArray(value.services)
    && value.services.every(service => isRecord(service) && isNames(service.name)
      && [service.id, service.url, service.group].every(field => typeof field === 'string'))
}

/** Null when the list cannot be read or is not in the expected form. */
export async function loadStudioDirectory(signal?: AbortSignal, fetcher: typeof fetch = fetch): Promise<StudioDirectory | null> {
  try {
    const response = await fetcher(DIRECTORY_URL, { signal })
    if (!response.ok) return null
    const body: unknown = await response.json()
    return isDirectory(body) ? body : null
  } catch {
    return null
  }
}
