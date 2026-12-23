import { PlaylistTab } from '@/stores/useAppStore'
import { useEffect, useMemo, useRef, useState } from 'react'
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

const NUMERIC_RE = /^[+-]?[$€£¥₹]?\s?\d[\d,.]*\s?%?$/
function isNumericCell(value: string): boolean {
  const trimmed = (value || '').trim()
  return trimmed.length > 0 && NUMERIC_RE.test(trimmed)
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

function formatHm(ts: number): string {
  if (!ts) return 'Live'
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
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

  const numericCols = useMemo(() => {
    const sample = (sheetData?.rows || []).slice(0, 30)
    return Array.from({ length: colCount }, (_, c) => {
      let nonEmpty = 0
      let numeric = 0
      for (const r of sample) {
        const v = String(r?.[c] ?? '').trim()
        if (v) {
          nonEmpty++
          if (isNumericCell(v)) numeric++
        }
      }
      return nonEmpty > 0 && numeric * 10 >= nonEmpty * 8
    })
  }, [sheetData?.rows, colCount])

  const bgColor = isLight ? '#FFFFFF' : '#111315'
  const topBarBg = isLight ? '#FAFAFA' : '#16191D'
  const headerBg = isLight ? '#F4F5F7' : '#1B1F24'
  const altRowBg = isLight ? '#FAFBFB' : '#14171B'
  const borderColor = isLight ? '#E2E5EA' : '#282D35'
  const textPrimary = isLight ? '#111827' : '#F3F4F6'
  const textBody = isLight ? '#1F2937' : '#D1D5DB'
  const textMuted = isLight ? '#6B7280' : '#9CA3AF'

  return (
    <div
      className="w-full h-full flex flex-col overflow-hidden select-none"
      style={{ backgroundColor: bgColor }}
    >
      {/* Slim Minimal Header Bar */}
      <div
        className="flex items-center justify-between gap-4 px-5 py-2.5 border-b shrink-0"
        style={{ backgroundColor: topBarBg, borderColor }}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <img src={sheetsIcon} alt="Google Sheets" className="w-4 h-4 shrink-0" />
          <span className="text-[13px] font-semibold truncate" style={{ color: textPrimary }}>
            {title}
          </span>
          {subtitle && (
            <span className="text-[11px] font-mono truncate" style={{ color: textMuted }}>
              {subtitle}
            </span>
          )}
        </div>

        {sheetData && (
          <span className="text-[11px] font-mono shrink-0" style={{ color: textMuted }}>
            {fromOfflineCache ? 'Cached ' : ''}
            {formatHm(sheetData.fetchedAt)} · {sheetData.totalRows} rows
          </span>
        )}
      </div>

      {/* Full-Bleed Crisp Spreadsheet Grid */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {isLoading && !sheetData ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-2.5">
            <Loader2 className="w-6 h-6 animate-spin text-[#16A34A]" />
            <span className="text-[13px]" style={{ color: textMuted }}>
              Loading Google Sheet…
            </span>
          </div>
        ) : errorMessage && !sheetData ? (
          <SlideUnavailableFallback slideTitle={title} fixHint={errorMessage} />
        ) : !sheetData || ((sheetData.headers?.length || 0) === 0 && (sheetData.rows?.length || 0) === 0) ? (
          <div className="flex-1 flex items-center justify-center">
            <span className="text-sm" style={{ color: textMuted }}>
              This worksheet or range is currently empty.
            </span>
          </div>
        ) : (
          <div className="flex-1 overflow-auto">
            <table className="w-full border-collapse text-left">
              <thead className="sticky top-0 z-10" style={{ backgroundColor: headerBg }}>
                <tr>
                  {Array.from({ length: colCount }).map((_, c) => (
                    <th
                      key={c}
                      className={`px-3 py-2 text-[12.5px] font-semibold border-b border-r last:border-r-0 whitespace-nowrap ${
                        numericCols[c] ? 'text-right' : 'text-left'
                      }`}
                      style={{ color: textPrimary, borderColor }}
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
                    style={{ backgroundColor: rIdx % 2 === 1 ? altRowBg : bgColor }}
                  >
                    {Array.from({ length: colCount }).map((_, c) => {
                      const val = String(row?.[c] ?? '')
                      const alignRight = numericCols[c] || isNumericCell(val)
                      return (
                        <td
                          key={c}
                          className={`px-3 py-1.5 text-[12.5px] border-b border-r last:border-r-0 whitespace-nowrap max-w-[280px] truncate ${
                            alignRight ? 'text-right font-mono tabular-nums' : 'text-left'
                          }`}
                          style={{ color: textBody, borderColor }}
                        >
                          {val}
                        </td>
                      )
                    })}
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
