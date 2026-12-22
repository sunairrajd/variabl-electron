import { PlaylistTab } from '@/stores/useAppStore'
import { useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { callWithFreshToken } from '@/services/playerAuth'
import SlideUnavailableFallback from './SlideUnavailableFallback'

interface M365ExcelDataResponse {
  itemId: string
  fileName: string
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

const memoryCache = new Map<string, { fetchedAtMs: number; ttlMs: number; data: M365ExcelDataResponse }>()

function makeCacheKey(playlistId: string, tab: PlaylistTab): string {
  const cfg = tab.m365Excel
  return `m365_excel:${playlistId}:${cfg?.itemId || ''}:${cfg?.sheetName || ''}:${cfg?.range || ''}`
}

function readOfflineCache(key: string): M365ExcelDataResponse | null {
  const mem = memoryCache.get(key)
  if (mem) return mem.data
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return null
    return JSON.parse(raw) as M365ExcelDataResponse
  } catch {
    return null
  }
}

function writeOfflineCache(key: string, data: M365ExcelDataResponse): void {
  const ttlMs = Math.min(3600, Math.max(30, data.refreshInterval || 60)) * 1000
  memoryCache.set(key, { fetchedAtMs: Date.now(), ttlMs, data })
  try {
    localStorage.setItem(key, JSON.stringify(data))
  } catch {
    // ignore storage quota errors
  }
}

function formatHm(ts: number): string {
  if (!ts) return ''
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
  } catch {
    return ''
  }
}

export default function M365ExcelRenderer({ playlistId, tab, isActive, isPaused, onReady }: Props) {
  const cfg = tab.m365Excel
  const cacheKey = makeCacheKey(playlistId, tab)
  const isLight = (cfg?.theme || 'dark').toLowerCase() === 'light'

  const [sheetData, setSheetData] = useState<M365ExcelDataResponse | null>(() => readOfflineCache(cacheKey))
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

    if (!cfg?.itemId || !playlistId) {
      setIsLoading(false)
      setErrorMessage('Excel workbook configuration is missing. Re-add it from Variabl.')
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

      const res = await callWithFreshToken<M365ExcelDataResponse>((token) =>
        window.electronAPI.invoke('fetch-m365-excel', token, {
          playlistId,
          itemId: cfg.itemId!,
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
        code === 'NOT_CONNECTED' ||
        code === 'REAUTH_REQUIRED'

      if (requiresReconnect) {
        memoryCache.delete(cacheKey)
        try {
          localStorage.removeItem(cacheKey)
        } catch {
          // ignore
        }
        setSheetData(null)
        setErrorMessage('Reconnect Microsoft Excel in Variabl Integrations to resume displaying this workbook.')
      } else {
        const cached = readOfflineCache(cacheKey)
        if (cached) {
          setSheetData(cached)
          setFromOfflineCache(true)
          setErrorMessage(null)
        } else {
          setErrorMessage(
            res.errorBody?.error || 'Check your Microsoft Excel connection in Variabl Integrations and verify the file exists in OneDrive.'
          )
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
  }, [cacheKey, playlistId, cfg?.itemId, cfg?.sheetName, cfg?.range, cfg?.refreshInterval, isActive, isPaused])

  const title = tab.title || sheetData?.fileName || cfg?.fileName || 'Microsoft Excel'
  const subtitleParts = [
    sheetData?.sheetName || cfg?.sheetName || '',
    sheetData?.range && sheetData.range !== 'Used range' ? sheetData.range : cfg?.range || ''
  ].filter(Boolean)
  const subtitle = subtitleParts.join(' · ')
  const syncedHm = sheetData?.fetchedAt ? formatHm(sheetData.fetchedAt) : ''
  const colCount = Math.max(1, sheetData?.headers?.length || sheetData?.totalColumns || 0)

  return (
    <div
      className="w-full h-full flex flex-col overflow-hidden select-none"
      style={{ backgroundColor: isLight ? '#F8FAFC' : '#0A111F' }}
    >
      {/* Top Excel Header Bar */}
      <div
        className="flex items-center justify-between gap-4 px-9 py-5 shrink-0"
        style={{ backgroundColor: isLight ? '#ECFDF3' : '#0F261D' }}
      >
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="w-10 h-10 rounded-[10px] bg-[#21A366] flex items-center justify-center shrink-0">
            <span className="text-white font-extrabold text-xl leading-none">X</span>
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
                className="text-[13px] font-mono truncate"
                style={{ color: isLight ? '#047857' : '#86EFAC' }}
              >
                {subtitle}
              </p>
            )}
          </div>
        </div>

        {syncedHm && (
          <div
            className="px-3.5 py-1.5 rounded-full font-mono text-[13px] shrink-0"
            style={{
              backgroundColor: isLight ? '#DCFCE7' : 'rgba(255,255,255,0.08)',
              color: isLight
                ? fromOfflineCache
                  ? '#92400E'
                  : '#166534'
                : fromOfflineCache
                  ? '#FDE68A'
                  : '#BBF7D0'
            }}
          >
            {fromOfflineCache ? `Cached · ${syncedHm}` : `Updated ${syncedHm}`}
          </div>
        )}
      </div>

      {/* Main Content */}
      <div className="flex-1 min-h-0 p-6 flex flex-col">
        {isLoading && !sheetData ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-3.5">
            <Loader2 className="w-10 h-10 animate-spin text-[#21A366]" />
            <span className="text-base" style={{ color: isLight ? '#64748B' : '#94A3B8' }}>
              Loading Excel workbook…
            </span>
          </div>
        ) : errorMessage && !sheetData ? (
          <SlideUnavailableFallback slideTitle={title} fixHint={errorMessage} />
        ) : !sheetData || !sheetData.headers || sheetData.headers.length === 0 ? (
          <div className="flex-1 flex items-center justify-center">
            <span className="text-lg" style={{ color: isLight ? '#64748B' : '#94A3B8' }}>
              This worksheet has no visible rows.
            </span>
          </div>
        ) : (
          <div
            className="flex-1 min-h-0 rounded-2xl border overflow-auto"
            style={{
              borderColor: isLight ? '#E2E8F0' : '#1E293B',
              backgroundColor: isLight ? '#FFFFFF' : '#0F172A'
            }}
          >
            <table className="w-full border-collapse text-left">
              <thead
                className="sticky top-0 z-10"
                style={{ backgroundColor: isLight ? '#F1F5F9' : '#16253D' }}
              >
                <tr>
                  {sheetData.headers.map((heading, idx) => (
                    <th
                      key={idx}
                      className="px-5 py-4 text-[17px] font-semibold whitespace-nowrap"
                      style={{ color: isLight ? '#065F46' : '#86EFAC' }}
                    >
                      {heading || `Column ${idx + 1}`}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(sheetData.rows || []).map((row, rowIdx) => (
                  <tr
                    key={rowIdx}
                    style={{
                      backgroundColor:
                        rowIdx % 2 === 0
                          ? isLight
                            ? '#FFFFFF'
                            : '#0F172A'
                          : isLight
                            ? '#F8FAFC'
                            : '#152036'
                    }}
                  >
                    {Array.from({ length: colCount }).map((_, c) => (
                      <td
                        key={c}
                        className="px-5 py-3.5 text-[16px]"
                        style={{
                          color: isLight ? '#1E293B' : '#F1F5F9',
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
