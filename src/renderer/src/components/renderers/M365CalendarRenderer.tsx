import { PlaylistTab } from '@/stores/useAppStore'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { callWithFreshToken } from '@/services/playerAuth'
import SlideUnavailableFallback from './SlideUnavailableFallback'
import calendarIcon from '@/assets/apps/outlook-calendar.svg'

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
  if (isAllDay) return 'All day'
  const match = /T(\d{2}):(\d{2})/.exec(iso || '')
  if (!match) return (iso || '').slice(0, 16)
  const hour24 = parseInt(match[1], 10)
  const min = match[2]
  const suffix = hour24 >= 12 ? 'PM' : 'AM'
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12
  return `${hour12}:${min} ${suffix}`
}

function formatDayGroupLabel(datePart: string): string {
  if (!datePart || datePart.length < 10) return datePart
  try {
    const [y, m, d] = datePart.split('-').map(Number)
    const dt = new Date(y, m - 1, d)
    const now = new Date()
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    const tmr = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
    const tmrStr = `${tmr.getFullYear()}-${String(tmr.getMonth() + 1).padStart(2, '0')}-${String(tmr.getDate()).padStart(2, '0')}`
    const pretty = dt.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' })
    if (datePart === todayStr) return `TODAY · ${pretty}`
    if (datePart === tmrStr) return `TOMORROW · ${pretty}`
    return pretty.toUpperCase()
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

  const todayLabel = new Date().toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
  const title = tab.title || calData?.calendarName || cfg?.calendarName || 'Outlook Calendar'
  const showLocation = cfg?.showLocation !== false
  const showDescription = Boolean(cfg?.showDescription)
  const showOrganizer = Boolean(cfg?.showOrganizer)

  const bgColor = isLight ? '#FFFFFF' : '#111315'
  const topBarBg = isLight ? '#FAFAFA' : '#16191D'
  const dayStripBg = isLight ? '#F4F5F7' : '#1A1E23'
  const dividerColor = isLight ? '#E5E7EB' : '#262A32'
  const textPrimary = isLight ? '#111827' : '#F3F4F6'
  const textSecondary = isLight ? '#6B7280' : '#9CA3AF'
  const accentBlue = isLight ? '#0078D4' : '#38BDF8'

  const groupedEvents = useMemo(() => {
    const events = (calData?.events || []).slice(0, 40)
    const groups: Array<{ dayKey: string; label: string; items: M365CalendarEvent[] }> = []
    for (const ev of events) {
      const dayKey = (ev.startDateTime || '').slice(0, 10) || 'upcoming'
      const last = groups[groups.length - 1]
      if (last && last.dayKey === dayKey) {
        last.items.push(ev)
      } else {
        groups.push({ dayKey, label: formatDayGroupLabel(dayKey), items: [ev] })
      }
    }
    return groups
  }, [calData?.events])

  return (
    <div
      className="w-full h-full flex flex-col overflow-hidden select-none"
      style={{ backgroundColor: bgColor }}
    >
      {/* Slim Minimal Header Bar */}
      <div
        className="flex items-center justify-between gap-4 px-6 py-3 border-b shrink-0"
        style={{ backgroundColor: topBarBg, borderColor: dividerColor }}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <img src={calendarIcon} alt="Outlook Calendar" className="w-4 h-4 shrink-0" />
          <span className="text-[14px] font-semibold truncate" style={{ color: textPrimary }}>
            {title}
          </span>
          <span className="text-[12px] shrink-0" style={{ color: textSecondary }}>
            · {todayLabel}
            {fromOfflineCache ? ' · Cached' : ''}
          </span>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {(calData?.events?.length || 0) > 0 && (
            <span className="text-[11px] font-mono" style={{ color: textSecondary }}>
              {calData!.events.length} upcoming
            </span>
          )}
          <span className="font-mono font-medium text-[13.5px] tabular-nums" style={{ color: textPrimary }}>
            {clockText}
          </span>
        </div>
      </div>

      {/* Agenda Body */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {isLoading && !calData ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-2.5">
            <Loader2 className="w-6 h-6 animate-spin" style={{ color: accentBlue }} />
            <span className="text-[13px]" style={{ color: textSecondary }}>
              Loading Outlook Calendar…
            </span>
          </div>
        ) : errorMessage && !calData ? (
          <SlideUnavailableFallback slideTitle={title} fixHint={errorMessage} />
        ) : !calData || !calData.events || calData.events.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center px-8">
            <h2 className="text-base font-medium mb-1" style={{ color: textPrimary }}>
              No upcoming events
            </h2>
            <p className="text-[13px]" style={{ color: textSecondary }}>
              Schedule is clear for the next {cfg?.daysAhead || 7} days.
            </p>
          </div>
        ) : (
          <div className="flex-1 overflow-auto">
            {groupedEvents.map((group) => (
              <div key={group.dayKey}>
                <div
                  className="px-6 py-1.5 text-[11px] font-semibold tracking-wider border-b sticky top-0 z-10"
                  style={{
                    backgroundColor: dayStripBg,
                    color: textSecondary,
                    borderColor: dividerColor
                  }}
                >
                  {group.label}
                </div>
                {group.items.map((ev, idx) => {
                  const timeRange = ev.isAllDay
                    ? 'All day'
                    : ev.endDateTime
                      ? `${formatAgendaTime(ev.startDateTime, false)} – ${formatAgendaTime(ev.endDateTime, false)}`
                      : formatAgendaTime(ev.startDateTime, false)
                  const metaText = [
                    showLocation && ev.location ? ev.location : null,
                    showOrganizer && ev.organizerName ? ev.organizerName : null
                  ]
                    .filter(Boolean)
                    .join(' · ')

                  return (
                    <div
                      key={ev.id || `${ev.subject}_${ev.startDateTime}_${idx}`}
                      className="flex items-center gap-3 px-6 py-2.5 border-b"
                      style={{ borderColor: dividerColor }}
                    >
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: accentBlue }}
                      />
                      <div
                        className="w-40 shrink-0 font-mono text-[12px] tabular-nums whitespace-nowrap"
                        style={{ color: textSecondary }}
                      >
                        {timeRange}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div
                          className="text-[13.5px] font-medium truncate"
                          style={{ color: textPrimary }}
                        >
                          {ev.subject || 'Untitled Event'}
                        </div>
                        {showDescription && ev.description && (
                          <div
                            className="text-[12px] truncate mt-0.5"
                            style={{ color: textSecondary }}
                          >
                            {ev.description.replace(/\n/g, ' ')}
                          </div>
                        )}
                      </div>
                      {metaText && (
                        <div
                          className="w-56 shrink-0 text-right text-[12px] truncate"
                          style={{ color: textSecondary }}
                        >
                          {metaText}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
