import { PlaylistTab } from '@/stores/useAppStore'
import { useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { callWithFreshToken } from '@/services/playerAuth'
import PublicPowerBIRenderer from './PublicPowerBIRenderer'
import SlideUnavailableFallback from './SlideUnavailableFallback'
import powerbiIcon from '@/assets/apps/powerbi.svg'

interface PowerBIEmbedConfig {
  embedUrl: string
  accessToken: string
  tokenType: string
  expiresAt: number
  contentType: 'report' | 'dashboard'
  contentId: string
  workspaceId: string
  authType?: string
}

interface Props {
  playlistId: string
  tab: PlaylistTab
  isActive: boolean
  onReady: () => void
  onFail: () => void
}

// Memory-only cache for short-lived Power BI embed tokens (never persisted to disk)
const embedConfigCache = new Map<string, PowerBIEmbedConfig>()
const inFlightEmbedRequests = new Map<string, Promise<{ config?: PowerBIEmbedConfig; error?: string; requiresReconnect?: boolean }>>()
const REFRESH_BUFFER_MS = 10 * 60 * 1000

function isPublicPowerBITab(tab: PlaylistTab): boolean {
  if (tab.powerbi?.authType === 'public') return true
  const candidate = (tab.powerbi?.embedUrl || tab.url || '').toLowerCase()
  return !tab.powerbi?.contentId && candidate.includes('powerbi.') && candidate.includes('/view')
}

function getCacheKey(playlistId: string, tab: PlaylistTab): string {
  const cfg = tab.powerbi
  const authType = cfg?.authType || 'delegated'
  return `${playlistId}:${authType}:${cfg?.workspaceId || 'me'}:${cfg?.contentType || 'report'}:${cfg?.contentId || ''}`
}

function getValidCached(key: string): PowerBIEmbedConfig | null {
  const entry = embedConfigCache.get(key)
  if (!entry) return null
  if (entry.accessToken && entry.expiresAt - REFRESH_BUFFER_MS > Date.now()) {
    return entry
  }
  return null
}

function computeNextRefreshDelayMs(expiresAtMs: number): number {
  const minLead = 7 * 60 * 1000
  const maxLead = 15 * 60 * 1000
  const jitteredLead = minLead + Math.floor(Math.random() * (maxLead - minLead))
  return Math.max(60_000, expiresAtMs - jitteredLead - Date.now())
}

function mapPowerBIError(status: number, body?: { error?: string; code?: string; requiresReconnect?: boolean }): {
  message: string
  requiresReconnect: boolean
} {
  const code = body?.code
  const requiresReconnect =
    body?.requiresReconnect === true ||
    code === 'REAUTH_REQUIRED' ||
    code === 'NOT_CONNECTED' ||
    code === 'SP_NOT_CONNECTED' ||
    code === 'EXPIRED_CLIENT_SECRET' ||
    code === 'INVALID_CLIENT_SECRET'

  switch (code) {
    case 'NOT_CONNECTED':
    case 'SP_NOT_CONNECTED':
      return {
        message: 'Connect Microsoft Power BI in your Variabl dashboard (Integrations) to display this slide.',
        requiresReconnect: true
      }
    case 'EXPIRED_CLIENT_SECRET':
    case 'INVALID_CLIENT_SECRET':
      return {
        message: 'Power BI Service Principal secret expired or invalid. Update it in Variabl Integrations.',
        requiresReconnect: true
      }
    case 'CAPACITY_REQUIRED':
      return {
        message: 'Power BI workspace requires dedicated embedding capacity (Embedded A1+, Premium, or Fabric).',
        requiresReconnect: false
      }
    case 'SP_TENANT_SETTINGS_DISABLED':
      return {
        message: 'Service Principal API access is disabled in your Power BI tenant settings.',
        requiresReconnect: false
      }
    case 'MISSING_ADMIN_CONSENT':
      return {
        message: 'Microsoft Entra admin consent is required for this Power BI integration.',
        requiresReconnect: false
      }
    case 'REPORT_UNAVAILABLE':
    case 'WORKSPACE_NOT_ACCESSIBLE':
      return {
        message: 'This Power BI report or workspace is no longer accessible.',
        requiresReconnect: false
      }
    default:
      return {
        message: requiresReconnect
          ? 'Microsoft Power BI authorization expired. Reconnect it in your Variabl dashboard.'
          : body?.error || `Unable to load Power BI content right now (HTTP ${status || 'network'}).`,
        requiresReconnect
      }
  }
}

async function fetchPowerBIEmbedConfig(
  playlistId: string,
  tab: PlaylistTab,
  bypassCache = false
): Promise<{ config?: PowerBIEmbedConfig; error?: string; requiresReconnect?: boolean }> {
  const cfg = tab.powerbi
  if (!playlistId || !cfg?.contentId) {
    return { error: 'Power BI slide is missing its report or dashboard ID.' }
  }

  const key = getCacheKey(playlistId, tab)
  if (!bypassCache) {
    const cached = getValidCached(key)
    if (cached) return { config: cached }
    const existing = inFlightEmbedRequests.get(key)
    if (existing) return existing
  }

  const reqPromise = (async () => {
    const res = await callWithFreshToken<PowerBIEmbedConfig>((token) =>
      window.electronAPI.invoke('fetch-powerbi-embed', token, {
        playlistId,
        workspaceId: cfg.workspaceId || 'me',
        contentId: cfg.contentId!,
        contentType: cfg.contentType === 'dashboard' ? 'dashboard' : 'report',
        authType: cfg.authType,
        forceRefresh: false
      })
    )

    if (res.ok && res.data?.embedUrl && res.data?.accessToken) {
      embedConfigCache.set(key, res.data)
      return { config: res.data }
    }

    const mapped = mapPowerBIError(res.status, res.errorBody)
    if (mapped.requiresReconnect) {
      embedConfigCache.delete(key)
    }
    return { error: mapped.message, requiresReconnect: mapped.requiresReconnect }
  })().finally(() => {
    inFlightEmbedRequests.delete(key)
  })

  inFlightEmbedRequests.set(key, reqPromise)
  return reqPromise
}

export default function PowerBIRenderer({ playlistId, tab, isActive, onReady, onFail }: Props) {
  if (isPublicPowerBITab(tab)) {
    return <PublicPowerBIRenderer tab={tab} isActive={isActive} onReady={onReady} onFail={onFail} />
  }

  return (
    <AuthenticatedPowerBIRenderer
      playlistId={playlistId}
      tab={tab}
      isActive={isActive}
      onReady={onReady}
      onFail={onFail}
    />
  )
}

function AuthenticatedPowerBIRenderer({ playlistId, tab, onReady }: Props) {
  const pbiConfig = tab.powerbi
  const cacheKey = getCacheKey(playlistId, tab)

  const [hostUrl, setHostUrl] = useState<string>('')
  const [embedConfig, setEmbedConfig] = useState<PowerBIEmbedConfig | null>(() => getValidCached(cacheKey))
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState<boolean>(() => !getValidCached(cacheKey))
  const [isRendered, setIsRendered] = useState<boolean>(false)
  const [retryTick, setRetryTick] = useState<number>(0)

  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const hostReadyRef = useRef(false)
  const initializedSignatureRef = useRef<string>('')
  const lastTokenRef = useRef<string>('')
  const onReadyRef = useRef(onReady)

  useEffect(() => {
    onReadyRef.current = onReady
  }, [onReady])

  // Signal ready promptly so PlayerScreen transitions cleanly to the Power BI slide (which renders its own loader if still warming)
  useEffect(() => {
    onReadyRef.current()
  }, [playlistId, pbiConfig?.contentId])

  // Resolve local loopback Power BI host URL (ensures non-null origin in packaged file:// builds)
  useEffect(() => {
    let cancelled = false
    window.electronAPI
      .invoke('get-powerbi-host-url')
      .then((url) => {
        if (!cancelled && url) setHostUrl(url)
      })
      .catch((err) => {
        console.error('[PowerBIRenderer] Failed to get local Power BI host URL:', err)
      })
    return () => {
      cancelled = true
    }
  }, [])

  // Fetch short-lived Power BI embed config on mount or retry
  useEffect(() => {
    let cancelled = false
    if (!pbiConfig?.contentId) {
      setIsLoading(false)
      setErrorMessage('Power BI slide configuration is incomplete. Re-add it from Variabl.')
      return
    }

    const cached = retryTick === 0 ? getValidCached(cacheKey) : null
    if (cached) {
      setEmbedConfig(cached)
      setErrorMessage(null)
      setIsLoading(false)
      return
    }

    if (retryTick === 0) {
      setIsLoading(true)
    }

    fetchPowerBIEmbedConfig(playlistId, tab, retryTick > 0).then((res) => {
      if (cancelled) return
      if (res.config) {
        setEmbedConfig(res.config)
        setErrorMessage(null)
      } else {
        setErrorMessage(res.error || 'Unable to load Power BI dashboard.')
      }
      setIsLoading(false)
    })

    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playlistId, cacheKey, retryTick])

  // Automatic 30s background retry when offline or errored
  useEffect(() => {
    if (!errorMessage || embedConfig) return
    const timer = setTimeout(() => setRetryTick((t) => t + 1), 30_000)
    return () => clearTimeout(timer)
  }, [errorMessage, embedConfig])

  // Background silent token refresh loop ~7–15 minutes before expiry
  useEffect(() => {
    if (!embedConfig?.expiresAt || !pbiConfig?.contentId) return
    const waitMs = computeNextRefreshDelayMs(embedConfig.expiresAt)
    const timer = setTimeout(async () => {
      const refreshed = await fetchPowerBIEmbedConfig(playlistId, tab, true)
      if (refreshed.config) {
        setEmbedConfig(refreshed.config)
        setErrorMessage(null)
      } else if (refreshed.requiresReconnect) {
        setEmbedConfig(null)
        setErrorMessage(refreshed.error || 'Power BI authorization expired.')
      }
    }, waitMs)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [embedConfig?.expiresAt, playlistId, cacheKey])

  // Push init or silent setAccessToken updates to the host iframe
  const sendConfigToHost = (cfg: PowerBIEmbedConfig) => {
    const win = iframeRef.current?.contentWindow
    if (!win || !hostReadyRef.current) return

    const signature = `${cfg.contentType}:${cfg.contentId}:${cfg.embedUrl}:${pbiConfig?.pageName || ''}`
    if (initializedSignatureRef.current === signature) {
      if (cfg.accessToken && cfg.accessToken !== lastTokenRef.current) {
        lastTokenRef.current = cfg.accessToken
        win.postMessage(
          { target: 'variabl-pbi-host', type: 'setAccessToken', accessToken: cfg.accessToken },
          '*'
        )
      }
      return
    }

    initializedSignatureRef.current = signature
    lastTokenRef.current = cfg.accessToken
    setIsRendered(false)
    win.postMessage(
      {
        target: 'variabl-pbi-host',
        type: 'init',
        contentType: cfg.contentType || pbiConfig?.contentType || 'report',
        contentId: cfg.contentId || pbiConfig?.contentId || '',
        embedUrl: cfg.embedUrl,
        accessToken: cfg.accessToken,
        tokenType: cfg.tokenType || 'Aad',
        pageName: pbiConfig?.pageName || ''
      },
      '*'
    )
  }

  useEffect(() => {
    if (embedConfig && hostReadyRef.current) {
      sendConfigToHost(embedConfig)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [embedConfig, pbiConfig?.pageName])

  // Listen to messages from our local Power BI host iframe
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const msg = event.data
      if (!msg || msg.source !== 'variabl-pbi-host') return
      if (event.source !== iframeRef.current?.contentWindow) return

      if (msg.type === 'host-ready') {
        hostReadyRef.current = true
        if (embedConfig) {
          sendConfigToHost(embedConfig)
        }
      } else if (msg.type === 'rendered') {
        setIsRendered(true)
        onReadyRef.current()
      } else if (msg.type === 'loaded') {
        if ((embedConfig?.contentType || pbiConfig?.contentType) === 'dashboard') {
          setTimeout(() => setIsRendered(true), 400)
        }
      } else if (msg.type === 'error') {
        console.warn('[PowerBIRenderer] SDK embed error:', msg.detail)
        const detailStr = String(msg.detail || '').toLowerCase()
        if (detailStr.includes('token') || detailStr.includes('expired') || detailStr.includes('unauthorized')) {
          embedConfigCache.delete(cacheKey)
          setRetryTick((t) => t + 1)
        }
      }
    }

    window.addEventListener('message', handleMessage)
    return () => window.removeEventListener('message', handleMessage)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [embedConfig, cacheKey, pbiConfig?.contentType, pbiConfig?.pageName])

  // Safety reveal in case Power BI emits `loaded` without `rendered`
  useEffect(() => {
    if (!embedConfig || isRendered) return
    const timer = setTimeout(() => setIsRendered(true), 9000)
    return () => clearTimeout(timer)
  }, [embedConfig, isRendered])

  if (!isLoading && errorMessage && !embedConfig) {
    return (
      <SlideUnavailableFallback
        slideTitle={tab.title || 'Microsoft Power BI'}
        fixHint={errorMessage}
      />
    )
  }

  if (!embedConfig || !hostUrl) {
    return (
      <div className="w-full h-full bg-[#0B0D10] flex flex-col items-center justify-center p-12 text-center">
        <div className="w-16 h-16 rounded-2xl bg-[#1A1E24] flex items-center justify-center mb-4">
          <img src={powerbiIcon} alt="Power BI" className="w-9 h-9" />
        </div>
        <h2 className="text-xl font-semibold text-white mb-3">{tab.title || 'Microsoft Power BI'}</h2>
        <Loader2 className="w-6 h-6 animate-spin text-[#DAFA51] mb-2" />
        <p className="text-sm text-white/60">Loading Power BI dashboard…</p>
      </div>
    )
  }

  return (
    <div className="w-full h-full bg-[#0B0D10] relative overflow-hidden">
      <iframe
        ref={iframeRef}
        src={hostUrl}
        title={tab.title || 'Microsoft Power BI'}
        allow="fullscreen"
        allowFullScreen
        className="w-full h-full border-0 block"
      />
      <div
        className={`absolute inset-0 bg-[#0B0D10] flex flex-col items-center justify-center pointer-events-none transition-opacity duration-300 ${
          isRendered ? 'opacity-0' : 'opacity-100'
        }`}
      >
        <div className="w-16 h-16 rounded-2xl bg-[#1A1E24] flex items-center justify-center mb-4">
          <img src={powerbiIcon} alt="Power BI" className="w-9 h-9" />
        </div>
        <h2 className="text-xl font-semibold text-white mb-3">{tab.title || 'Microsoft Power BI'}</h2>
        <Loader2 className="w-6 h-6 animate-spin text-[#DAFA51] mb-2" />
        <p className="text-sm text-white/60">Rendering Power BI report…</p>
      </div>
    </div>
  )
}
