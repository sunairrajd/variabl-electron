import { PlaylistTab } from '@/stores/useAppStore'
import { useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { callWithFreshToken } from '@/services/playerAuth'
import SlideUnavailableFallback from './SlideUnavailableFallback'
import sheetsIcon from '@/assets/apps/sheets.svg'

interface GoogleSheetDataResponse {
  spreadsheetId: string
  spreadsheetName: string
  sheetName: string
  range: string
  headers: string[]
  rows: string[][]
  totalRows: number
  totalColumns: number
  fetchedAt: number
  refreshInterval: number
  cached: boolean
}

interface Props {
  playlistId: string
  tab: PlaylistTab
  isActive: boolean
  isPaused?: boolean
  onReady: () => void
  onFail: () => void
}

const memoryCache = new Map<string, { fetchedAtMs: number; ttlMs: number; data: GoogleSheetDataResponse }>()

function makeCacheKey(playlistId: string, tab: PlaylistTab): string {
  const cfg = tab.googleSheet
  return `gsheet_priv:${playlistId}:${cfg?.spreadsheetId || ''}:${cfg?.sheetName || ''}:${cfg?.range || ''}`
}

function readOfflineCache(key: string): GoogleSheetDataResponse | null {
  const mem = memoryCache.get(key)
  if (mem) return mem.data
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return null
    return JSON.parse(raw) as GoogleSheetDataResponse
  } catch {
    return null
  }
}

function writeOfflineCache(key: string, data: GoogleSheetDataResponse): void {
  const ttlMs = Math.min(3600, Math.max(30, data.refreshInterval || 60)) * 1000
  memoryCache.set(key, { fetchedAtMs: Date.now(), ttlMs, data })
  try {
    localStorage.setItem(key, JSON.stringify(data))
  } catch {
    // ignore storage quota errors
  }
}

function formatClockTime(ts: number): string {
  if (!ts) return 'Live'
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
  } catch {
    return 'Live'
  }
}

export default function GoogleSheetPrivateRenderer({ playlistId, tab, isActive, isPaused, onReady }: Props) {
  const cfg = tab.googleSheet
  const cacheKey = makeCacheKey(playlistId, tab)
  const isLight = (cfg?.theme || 'dark').toLowerCase() === 'light'

  const [sheetData, setSheetData] = useState<GoogleSheetDataResponse | null>(() => readOfflineCache(cacheKey))
  const [fromOfflineCache, setFromOfflineCache] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState<boolean>(() => !readOfflineCache(cacheKey))

  const onReadyRef = useRef(onReady)
  useEffect(() => {
    onReadyRef.current = onReady
  }, [onReady])

  useEffect(() => {
    onReadyRef.current()
  }, [cacheKey])

  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | null = null

    if (!cfg?.spreadsheetId || !playlistId) {
      setIsLoading(false)
      setErrorMessage('Private Google Sheet configuration is incomplete. Re-add it from Variabl.')
      return
    }

    const refreshSec = Math.min(3600, Math.max(30, cfg.refreshInterval || 60))

    const loadData = async () => {
      if (isPaused) {
        timer = setTimeout(loadData, 2500)
        return
      }

      const mem = memoryCache.get(cacheKey)
      if (mem && Date.now() - mem.fetchedAtMs < mem.ttlMs) {
        if (!cancelled) {
          setSheetData(mem.data)
          setFromOfflineCache(false)
          setErrorMessage(null)
          setIsLoading(false)
        }
        timer = setTimeout(loadData, Math.max(5000, mem.ttlMs - (Date.now() - mem.fetchedAtMs)))
        return
      }

      const res = await callWithFreshToken<GoogleSheetDataResponse>((token) =>
        window.electronAPI.invoke('fetch-google-sheet', token, {
          playlistId,
          spreadsheetId: cfg.spreadsheetId!,
          sheetName: cfg.sheetName || undefined,
          range: cfg.range || undefined,
          refreshInterval: refreshSec,
          forceRefresh: false
        })
      )

      if (cancelled) return

      if (res.ok && res.data) {
        writeOfflineCache(cacheKey, res.data)
        setSheetData(res.data)
        setFromOfflineCache(false)
        setErrorMessage(null)
        setIsLoading(false)
        timer = setTimeout(loadData, refreshSec * 1000)
        return
      }

      const code = res.errorBody?.code
      const requiresReconnect =
        res.errorBody?.requiresReconnect === true ||
        code === 'TOKEN_REFRESH_FAILED' ||
        code === 'NOT_CONNECTED'

      if (requiresReconnect) {
        memoryCache.delete(cacheKey)
        try {
          localStorage.removeItem(cacheKey)
        } catch {
          // ignore
        }
        setSheetData(null)
        setErrorMessage('Reconnect Google Sheets in Variabl Integrations to resume displaying this spreadsheet.')
      } else {
        const cached = readOfflineCache(cacheKey)
        if (cached) {
          setSheetData(cached)
          setFromOfflineCache(true)
          setErrorMessage(null)
        } else {
          const msg =
            code === 'PERMISSION_DENIED'
              ? 'Permission to this Google Sheet was revoked. Re-select it via Google Picker in Variabl.'
              : code === 'FILE_NOT_FOUND'
                ? 'This Google Sheet was deleted or is no longer accessible.'
                : code === 'INVALID_RANGE'
                  ? 'The configured worksheet or range is invalid for this spreadsheet.'
                  : res.errorBody?.error || 'Unable to load Google Sheet data right now.'
          setErrorMessage(msg)
        }
      }

      setIsLoading(false)
      timer = setTimeout(loadData, requiresReconnect ? 60_000 : Math.min(refreshSec * 1000, 30_000))
    }

    loadData()
    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheKey, playlistId, cfg?.spreadsheetId, cfg?.sheetName, cfg?.range, cfg?.refreshInterval, isActive, isPaused])

  const title = sheetData?.spreadsheetName || cfg?.spreadsheetName || tab.title || 'Google Sheet'
  const subtitleParts = [
    sheetData?.sheetName || cfg?.sheetName || '',
    sheetData?.range || cfg?.range || ''
  ].filter(Boolean)
  const subtitle = subtitleParts.join(' · ')

  const colCount = Math.max(1, sheetData?.totalColumns || sheetData?.headers?.length || 0)

  return (
    <div
      className="w-full h-full flex flex-col overflow-hidden select-none"
      style={{
        backgroundColor: isLight ? '#F8FAFC' : '#0B1120',
        padding: '32px 40px'
      }}
    >
      {/* Top Signage Header */}
      <div className="flex items-center justify-between gap-4 pb-5 shrink-0">
        <div className="flex items-center gap-3.5 min-w-0">
          <div
            className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0 border"
            style={{
              backgroundColor: isLight ? '#ECFDF3' : 'rgba(20, 83, 45, 0.45)',
              borderColor: isLight ? 'rgba(22, 163, 74, 0.35)' : 'rgba(34, 197, 94, 0.35)'
            }}
          >
            <img src={sheetsIcon} alt="Google Sheets" className="w-6 h-6" />
          </div>
          <div className="min-w-0">
            <h1
              className="text-2xl font-semibold truncate"
              style={{ color: isLight ? '#0F172A' : '#FFFFFF' }}
            >
              {title}
            </h1>
            {subtitle && (
              <p
                className="text-sm truncate"
                style={{ color: isLight ? '#64748B' : '#94A3B8' }}
              >
                {subtitle}
              </p>
            )}
          </div>
        </div>

        {sheetData && (
          <div
            className="flex items-center gap-2 px-3.5 py-1.5 rounded-full border shrink-0 text-[13px] font-medium"
            style={{
              backgroundColor: isLight ? '#F1F5F9' : '#1E293B',
              borderColor: isLight ? '#E2E8F0' : '#273548',
              color: isLight ? '#334155' : '#CBD5E1'
            }}
          >
            <span
              className="w-2 h-2 rounded-full"
              style={{ backgroundColor: fromOfflineCache ? '#F59E0B' : isLight ? '#16A34A' : '#22C55E' }}
            />
            <span>
              {fromOfflineCache ? 'Cached · ' : 'Updated '}
              {formatClockTime(sheetData.fetchedAt)} · {sheetData.totalRows} rows
            </span>
          </div>
        )}
      </div>

      {/* Main Table Card */}
      <div
        className="flex-1 min-h-0 rounded-[18px] border overflow-hidden flex flex-col"
        style={{
          backgroundColor: isLight ? '#FFFFFF' : '#111827',
          borderColor: isLight ? '#E2E8F0' : '#273548'
        }}
      >
        {isLoading && !sheetData ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-3">
            <Loader2 className="w-7 h-7 animate-spin text-[#DAFA51]" />
            <span className="text-sm" style={{ color: isLight ? '#64748B' : '#94A3B8' }}>
              Loading Google Sheet data…
            </span>
          </div>
        ) : errorMessage && !sheetData ? (
          <SlideUnavailableFallback slideTitle={title} fixHint={errorMessage} />
        ) : !sheetData || ((sheetData.headers?.length || 0) === 0 && (sheetData.rows?.length || 0) === 0) ? (
          <div className="flex-1 flex items-center justify-center">
            <span className="text-base" style={{ color: isLight ? '#64748B' : '#94A3B8' }}>
              This worksheet or range is currently empty.
            </span>
          </div>
        ) : (
          <div className="flex-1 overflow-auto">
            <table className="w-full border-collapse text-left">
              <thead
                className="sticky top-0 z-10"
                style={{ backgroundColor: isLight ? '#F1F5F9' : '#1E293B' }}
              >
                <tr>
                  {Array.from({ length: colCount }).map((_, c) => (
                    <th
                      key={c}
                      className="px-5 py-3.5 text-[15px] font-semibold border-b whitespace-nowrap"
                      style={{
                        color: isLight ? '#0F172A' : '#F8FAFC',
                        borderColor: isLight ? '#E2E8F0' : '#273548'
                      }}
                    >
                      {sheetData.headers?.[c] || `Col ${c + 1}`}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(sheetData.rows || []).map((row, rIdx) => (
                  <tr
                    key={rIdx}
                    style={{
                      backgroundColor:
                        rIdx % 2 === 0
                          ? isLight
                            ? '#FFFFFF'
                            : '#111827'
                          : isLight
                            ? '#F8FAFC'
                            : '#0F172A'
                    }}
                  >
                    {Array.from({ length: colCount }).map((_, c) => (
                      <td
                        key={c}
                        className="px-5 py-3 text-[15px] border-b"
                        style={{
                          color: isLight ? '#334155' : '#E2E8F0',
                          borderColor: isLight ? '#E2E8F0' : '#1E293B',
                          fontWeight: c === 0 ? 500 : 400
                        }}
                      >
                        {row?.[c] ?? ''}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
