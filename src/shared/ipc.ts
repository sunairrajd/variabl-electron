/**
 * Single source of truth for IPC channels shared between the main and renderer
 * processes. The renderer only ever touches channels listed here, and the
 * preload script enforces the whitelist at runtime.
 */

export interface MonitorInfo {
  id: number
  label: string
  bounds: { x: number; y: number; width: number; height: number }
  isPrimary: boolean
}

export interface SystemMemory {
  total: number
  free: number
}

export interface MediaCacheConfig {
  /** Explicit total cache ceiling in bytes, or null for automatic disk-space sizing. */
  maxTotalBytes: number | null
  /** Explicit single-file ceiling in bytes, or null for automatic default (1 GiB). */
  maxSingleFileBytes: number | null
}

export interface MediaCacheStats {
  cacheDir: string
  usedBytes: number
  fileCount: number
  effectiveMaxTotalBytes: number
  effectiveMaxSingleFileBytes: number
  freeDiskBytes: number | null
  config: MediaCacheConfig
}

/** Request args and response type for every renderer→main `invoke` channel. */
export interface IpcInvokeContract {
  'get-monitors': { args: []; result: MonitorInfo[] }
  'get-app-version': { args: []; result: string }
  'get-system-info': { args: []; result: { computerName: string; os: string } }
  'get-system-memory': { args: []; result: SystemMemory }
  'set-display': { args: [displayId: number]; result: void }
  'show-website': { args: [url: string]; result: void }
  'hide-website': { args: []; result: void }
  'store-get': { args: [key: string]; result: unknown }
  'store-set': { args: [key: string, value: unknown]; result: void }
  'app-restart': { args: []; result: void }
  'toggle-kiosk': { args: [enabled: boolean]; result: void }
  'open-external': { args: [url: string]; result: void }
  'fetch-playlists': { args: [baseUrl: string, token: string]; result: any }
  'fetch-custom-token': { args: [baseUrl: string, token: string]; result: { customToken: string } }
  'sync-playlist': { args: [baseUrl: string, token: string, playlistId: string, tabs: any[]]; result: any }
  'sync-device-screens': { args: [baseUrl: string, token: string, devicePayload: any, screensData: any[]]; result: any }
  'get-pending-auth-url': { args: []; result: string | null }
  'start-player': { args: [playlist: any]; result: void }
  'stop-player': { args: []; result: void }
  'player-pause': { args: []; result: void }
  'player-resume': { args: []; result: void }
  'player-inactive': { args: []; result: void }
  'install-update': { args: []; result: void }
  'start-secondary-players': { args: [assignments: Record<number, any>]; result: void }
  'close-secondary-players': { args: []; result: void }
  'player-ready': { args: [monitorId: number]; result: void }
  'ensure-primary-window': { args: []; result: void }
  'logout-all': { args: []; result: void }
  'track-rotation': {
    args: [
      baseUrl: string,
      token: string,
      eventData: {
        screenId: string | null
        playlistId: string | null
        eventId: string
        count?: number
        timestamp: number
        date: string
      }
    ]
    result: any
  }
  'minimize-window': { args: []; result: void }
  'fetch-cached-pdf': { args: [url: string]; result: { data: Uint8Array; cached: boolean } }
  'cache-media-video': { args: [url: string]; result: { url: string; cached: boolean } }
  'get-media-cache-stats': { args: []; result: MediaCacheStats }
  'set-media-cache-config': { args: [config: Partial<MediaCacheConfig>]; result: MediaCacheStats }
  'get-powerbi-host-url': { args: []; result: string }
  'fetch-powerbi-embed': {
    args: [
      token: string,
      payload: {
        playlistId: string
        workspaceId: string
        contentId: string
        contentType: 'report' | 'dashboard'
        authType?: string
        forceRefresh?: boolean
      }
    ]
    result: { ok: boolean; status: number; data?: any; errorBody?: any }
  }
  'fetch-google-sheet': {
    args: [
      token: string,
      payload: {
        playlistId: string
        spreadsheetId: string
        sheetName?: string
        range?: string
        refreshInterval?: number
        forceRefresh?: boolean
      }
    ]
    result: { ok: boolean; status: number; data?: any; errorBody?: any }
  }
  'fetch-m365-excel': {
    args: [
      token: string,
      payload: {
        playlistId: string
        itemId: string
        sheetName?: string
        range?: string
        refreshInterval?: number
        forceRefresh?: boolean
      }
    ]
    result: { ok: boolean; status: number; data?: any; errorBody?: any }
  }
  'fetch-m365-calendar': {
    args: [
      token: string,
      payload: {
        playlistId: string
        calendarId: string
        daysAhead?: number
        timeZone?: string
        refreshInterval?: number
        forceRefresh?: boolean
      }
    ]
    result: { ok: boolean; status: number; data?: any; errorBody?: any }
  }
  'fetch-bbc-rss': {
    args: [feedId: string | undefined, explicitUrl: string | undefined]
    result: {
      articles: Array<{
        title: string
        description: string
        link: string
        publishedAtMs: number | null
        imageUrl: string | null
      }>
    }
  }
}

export type InvokeChannel = keyof IpcInvokeContract
export type InvokeArgs<C extends InvokeChannel> = IpcInvokeContract[C]['args']
export type InvokeResult<C extends InvokeChannel> = IpcInvokeContract[C]['result']

/** Runtime whitelist mirroring {@link IpcInvokeContract}. */
export const INVOKE_CHANNELS = [
  'get-monitors',
  'get-app-version',
  'get-system-info',
  'get-system-memory',
  'set-display',
  'show-website',
  'hide-website',
  'store-get',
  'store-set',
  'app-restart',
  'toggle-kiosk',
  'open-external',
  'fetch-playlists',
  'fetch-custom-token',
  'sync-playlist',
  'sync-device-screens',
  'get-pending-auth-url',
  'start-player',
  'stop-player',
  'player-pause',
  'player-resume',
  'player-inactive',
  'install-update',
  'start-secondary-players',
  'close-secondary-players',
  'player-ready',
  'ensure-primary-window',
  'logout-all',
  'track-rotation',
  'minimize-window',
  'fetch-cached-pdf',
  'cache-media-video',
  'get-media-cache-stats',
  'set-media-cache-config',
  'get-powerbi-host-url',
  'fetch-powerbi-embed',
  'fetch-google-sheet',
  'fetch-m365-excel',
  'fetch-m365-calendar',
  'fetch-bbc-rss'
] as const satisfies readonly InvokeChannel[]

/** Fire-and-forget renderer→main channels — populated in later tasks. */
export const SEND_CHANNELS: readonly string[] = []

/** Main→renderer push-event channels — populated in later tasks. */
export const EVENT_CHANNELS: readonly string[] = ['auth-url', 'auth-window-state', 'update-ready', 'monitor-closed', 'start-countdown', 'force-logout']

// Compile-time guard: every contract channel must appear in INVOKE_CHANNELS.
type UnlistedChannel = Exclude<InvokeChannel, (typeof INVOKE_CHANNELS)[number]>
const _whitelistIsComplete: [UnlistedChannel] extends [never] ? true : UnlistedChannel = true
void _whitelistIsComplete

export interface ElectronApi {
  invoke<C extends InvokeChannel>(channel: C, ...args: InvokeArgs<C>): Promise<InvokeResult<C>>
  send(channel: string, ...args: unknown[]): void
  on(channel: string, callback: (...args: unknown[]) => void): () => void
}

declare global {
  interface Window {
    electronAPI: ElectronApi
  }
}
