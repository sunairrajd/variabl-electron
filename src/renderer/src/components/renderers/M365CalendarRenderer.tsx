import { PlaylistTab } from '@/stores/useAppStore'
import { useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { callWithFreshToken } from '@/services/playerAuth'
import SlideUnavailableFallback from './SlideUnavailableFallback'

interface M365CalendarEvent {
  id: string
  subject: string
  startDateTime: string
  endDateTime: string
  timeZone?: string
  isAllDay: boolean
  location?: string | null
  description?: string | null
  organizerName?: string | null
  showAs?: string | null
  isCancelled?: boolean
}

interface M365CalendarDataResponse {
  calendarId: string
  calendarName: string
  timeZone: string
  daysAhead: number
  rangeStart: string
  rangeEnd: string
  events: M365CalendarEvent[]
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

const memoryCache = new Map<string, { fetchedAtMs: number; ttlMs: number; data: M365CalendarDataResponse }>()

function makeCacheKey(playlistId: string, tab: PlaylistTab): string {
  const cfg = tab.m365Calendar
  return `m365_cal:${playlistId}:${cfg?.calendarId || 'primary'}:${cfg?.daysAhead || 7}:${cfg?.timeZone || 'UTC'}`
}

function readOfflineCache(key: string): M365CalendarDataResponse | null {
  const mem = memoryCache.get(key)
  if (mem) return mem.data
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return null
    return JSON.parse(raw) as M365CalendarDataResponse
  } catch {
    return null
  }
}

function writeOfflineCache(key: string, data: M365CalendarDataResponse): void {
  const ttlMs = Math.min(3600, Math.max(30, data.refreshInterval || 60)) * 1000
  memoryCache.set(key, { fetchedAtMs: Date.now(), ttlMs, data })
  try {
    localStorage.setItem(key, JSON.stringify(data))
  } catch {
    // ignore storage quota errors
  }
}

function formatCurrentClock(): string {
  return new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: true })
}

function formatAgendaTime(iso: string, isAllDay: boolean): string {
  if (isAllDay) return 'All Day'
  const match = /T(\d{2}):(\d{2})/.exec(iso || '')
  if (!match) return (iso || '').slice(0, 16)
  const hour24 = parseInt(match[1], 10)
  const min = match[2]
  const suffix = hour24 >= 12 ? 'PM' : 'AM'
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12
  return `${hour12}:${min} ${suffix}`
}

function formatAgendaDate(iso: string): string {
  const datePart = (iso || '').slice(0, 10)
  if (datePart.length < 10) return ''
  try {
    const [y, m, d] = datePart.split('-').map(Number)
    const dt = new Date(y, m - 1, d)
    return dt.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
  } catch {
    return datePart
  }
}

export default function M365CalendarRenderer({ playlistId, tab, isActive, isPaused, onReady }: Props) {
  const cfg = tab.m365Calendar
  const cacheKey = makeCacheKey(playlistId, tab)
  const isLight = (cfg?.theme || 'dark').toLowerCase() === 'light'

  const [calData, setCalData] = useState<M365CalendarDataResponse | null>(() => readOfflineCache(cacheKey))
  const [fromOfflineCache, setFromOfflineCache] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState<boolean>(() => !readOfflineCache(cacheKey))
  const [clockText, setClockText] = useState<string>(() => formatCurrentClock())

  const onReadyRef = useRef(onReady)
  useEffect(() => {
    onReadyRef.current = onReady
  }, [onReady])

  useEffect(() => {
    onReadyRef.current()
  }, [cacheKey])

  useEffect(() => {
    if (!isActive) return
    setClockText(formatCurrentClock())
    const timer = setInterval(() => setClockText(formatCurrentClock()), 15_000)
    return () => clearInterval(timer)
  }, [isActive])

  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | null = null

    if (!cfg || !playlistId) {
      setIsLoading(false)
      setErrorMessage('Outlook Calendar configuration is missing. Re-add it from Variabl.')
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
          setCalData(mem.data)
          setFromOfflineCache(false)
          setErrorMessage(null)
          setIsLoading(false)
        }
        timer = setTimeout(loadData, Math.max(5000, mem.ttlMs - (Date.now() - mem.fetchedAtMs)))
        return
      }

      const res = await callWithFreshToken<M365CalendarDataResponse>((token) =>
        window.electronAPI.invoke('fetch-m365-calendar', token, {
          playlistId,
          calendarId: cfg.calendarId || 'primary',
          daysAhead: cfg.daysAhead || 7,
          timeZone: cfg.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
          refreshInterval: refreshSec,
          forceRefresh: false
        })
      )

      if (cancelled) return

      if (res.ok && res.data) {
        writeOfflineCache(cacheKey, res.data)
        setCalData(res.data)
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
        setCalData(null)
        setErrorMessage('Reconnect Outlook Calendar in Variabl Integrations to resume displaying events.')
      } else {
        const cached = readOfflineCache(cacheKey)
        if (cached) {
          setCalData(cached)
          setFromOfflineCache(true)
          setErrorMessage(null)
        } else {
          setErrorMessage(
            res.errorBody?.error || 'Check your Outlook Calendar connection in Variabl Integrations and ensure this device is online.'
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
  }, [cacheKey, playlistId, cfg?.calendarId, cfg?.daysAhead, cfg?.timeZone, cfg?.refreshInterval, isActive, isPaused])

  const now = new Date()
  const dayNum = now.getDate()
  const todayLabel = now.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })
  const title = tab.title || calData?.calendarName || cfg?.calendarName || 'Outlook Calendar'
  const showLocation = cfg?.showLocation !== false
  const showDescription = Boolean(cfg?.showDescription)
  const showOrganizer = Boolean(cfg?.showOrganizer)

  const accentBlue = '#0078D4'
  const textPrimary = isLight ? '#0F172A' : '#F8FAFC'
  const textSecondary = isLight ? '#475569' : '#94A3B8'

  return (
    <div
      className="w-full h-full flex flex-col overflow-hidden select-none"
      style={{ backgroundColor: isLight ? '#F8FAFC' : '#070D19' }}
    >
      {/* Header Bar */}
      <div
        className="flex items-center justify-between gap-4 px-10 py-5 shrink-0"
        style={{ backgroundColor: isLight ? '#EFF6FF' : '#0E223D' }}
      >
        <div className="flex items-center gap-4 min-w-0">
          <div
            className="w-11 h-11 rounded-xl flex items-center justify-center text-white font-bold text-xl shrink-0"
            style={{ backgroundColor: accentBlue }}
          >
            {dayNum}
          </div>
          <div className="min-w-0">
            <h1 className="text-[26px] font-semibold truncate" style={{ color: textPrimary }}>
              {title}
            </h1>
            <p className="text-sm" style={{ color: isLight ? accentBlue : '#7DD3FC' }}>
              {todayLabel}
              {fromOfflineCache ? ' · Cached' : ''}
            </p>
          </div>
        </div>

        <div className="font-mono font-semibold text-[28px] shrink-0" style={{ color: textPrimary }}>
          {clockText}
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 min-h-0 flex flex-col">
        {isLoading && !calData ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-3.5">
            <Loader2 className="w-10 h-10 animate-spin" style={{ color: accentBlue }} />
            <span className="text-base" style={{ color: textSecondary }}>
              Loading Outlook Calendar…
            </span>
          </div>
        ) : errorMessage && !calData ? (
          <SlideUnavailableFallback slideTitle={title} fixHint={errorMessage} />
        ) : !calData || !calData.events || calData.events.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center px-10">
            <h2 className="text-2xl font-semibold mb-2" style={{ color: textPrimary }}>
              No upcoming events
            </h2>
            <p className="text-base" style={{ color: textSecondary }}>
              Your schedule is clear for the next {cfg?.daysAhead || 7} days.
            </p>
          </div>
        ) : (
          <div className="flex-1 overflow-auto px-10 py-6 flex flex-col gap-3.5">
            {calData.events.slice(0, 20).map((ev, idx) => (
              <div
                key={ev.id || `${ev.subject}_${ev.startDateTime}_${idx}`}
                className="flex items-center rounded-2xl border px-6 py-4"
                style={{
                  backgroundColor: isLight ? '#FFFFFF' : '#111C31',
                  borderColor: isLight ? '#E2E8F0' : '#1E293B'
                }}
              >
                {/* Left Time Column */}
                <div className="w-44 shrink-0">
                  <div
                    className="font-mono font-bold text-xl"
                    style={{ color: isLight ? accentBlue : '#38BDF8' }}
                  >
                    {formatAgendaTime(ev.startDateTime, ev.isAllDay)}
                  </div>
                  {!ev.isAllDay && ev.endDateTime && (
                    <div className="font-mono text-[13px]" style={{ color: textSecondary }}>
                      to {formatAgendaTime(ev.endDateTime, false)}
                    </div>
                  )}
                  {ev.startDateTime && (
                    <div className="text-xs mt-1" style={{ color: textSecondary }}>
                      {formatAgendaDate(ev.startDateTime)}
                    </div>
                  )}
                </div>

                {/* Vertical Accent Bar */}
                <div
                  className="w-1 h-12 rounded-full shrink-0 mr-5"
                  style={{ backgroundColor: accentBlue }}
                />

                {/* Event Details */}
                <div className="min-w-0 flex-1">
                  <div
                    className="text-[22px] font-semibold leading-snug line-clamp-2"
                    style={{ color: textPrimary }}
                  >
                    {ev.subject || 'Untitled Event'}
                  </div>
                  {showLocation && ev.location && (
                    <div
                      className="text-[15px] font-medium truncate mt-1"
                      style={{ color: isLight ? accentBlue : '#7DD3FC' }}
                    >
                      {ev.location}
                    </div>
                  )}
                  {showDescription && ev.description && (
                    <div className="text-sm line-clamp-2 mt-1" style={{ color: textSecondary }}>
                      {ev.description}
                    </div>
                  )}
                  {showOrganizer && ev.organizerName && (
                    <div className="text-[13px] truncate mt-1" style={{ color: textSecondary }}>
                      Organizer: {ev.organizerName}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
