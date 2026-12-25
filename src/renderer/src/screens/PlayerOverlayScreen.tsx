import { useEffect, useState, useRef } from 'react'
import { Play, Pause, SkipForward, SkipBack, X, Search, Maximize, Link2, ArrowUp, ArrowDown, ArrowUpDown, Clock } from 'lucide-react'
import scrollIcon from '@/assets/scroll.svg'
import zoomIcon from '@/assets/zoom.svg'
import { PlaylistTab } from '@/stores/useAppStore'

import bbcnewsIcon from '@/assets/apps/bbcnews.svg'
import browserIcon from '@/assets/apps/browser.svg'
import excelIcon from '@/assets/apps/excel.svg'
import grafanaIcon from '@/assets/apps/grafana.svg'
import imageIcon from '@/assets/apps/image.svg'
import pdfIcon from '@/assets/apps/pdf.svg'
import videoIcon from '@/assets/apps/video.svg'
import lookerIcon from '@/assets/apps/looker.svg'
import messageIcon from '@/assets/apps/message.svg'
import outlookCalendarIcon from '@/assets/apps/outlook-calendar.svg'
import powerbiIcon from '@/assets/apps/powerbi.svg'
import sheetsIcon from '@/assets/apps/sheets.svg'
import weatherIcon from '@/assets/apps/weather.svg'
import youtubeIcon from '@/assets/apps/youtube.svg'

const getTabVisual = (tab: PlaylistTab): { icon: string; bgColor: string; isBrowser: boolean } => {
  if (!tab) return { icon: browserIcon, bgColor: '#FFFDF5', isBrowser: true }

  const type = tab.type?.toLowerCase() || ''
  const url = tab.url?.toLowerCase() || ''
  const favicon = tab.faviconURL?.toLowerCase() || ''

  if (type === 'google_sheet_private' || Boolean(tab.googleSheet)) {
    return { icon: sheetsIcon, bgColor: '#EEFFF4', isBrowser: false }
  }
  if (type === 'm365_excel' || Boolean(tab.m365Excel)) {
    return { icon: excelIcon, bgColor: '#ECFDF3', isBrowser: false }
  }
  if (type === 'm365_calendar' || Boolean(tab.m365Calendar)) {
    return { icon: outlookCalendarIcon, bgColor: '#EFF6FF', isBrowser: false }
  }
  if (type === 'pdf' || Boolean(tab.pdf)) {
    return { icon: pdfIcon, bgColor: '#FEF2F2', isBrowser: false }
  }
  if (type === 'weather' || Boolean(tab.weather)) {
    return { icon: weatherIcon, bgColor: '#EFF6FF', isBrowser: false }
  }
  if (type === 'bbcnews' || type === 'bbc_news' || Boolean(tab.bbcNews)) {
    return { icon: bbcnewsIcon, bgColor: '#FEF2F2', isBrowser: false }
  }
  if (type === 'powerbi' || Boolean(tab.powerbi) || url.includes('powerbi.com')) {
    return { icon: powerbiIcon, bgColor: '#FFFBEA', isBrowser: false }
  }
  if (
    type === 'youtube' ||
    favicon.includes('youtube.com') ||
    url.includes('youtube.com') ||
    url.includes('youtu.be')
  ) {
    return { icon: youtubeIcon, bgColor: '#FFF2EE', isBrowser: false }
  }
  if (type === 'image') {
    return { icon: imageIcon, bgColor: '#EEF7FF', isBrowser: false }
  }
  if (type === 'message' || type === 'announcement') {
    return { icon: messageIcon, bgColor: '#EEFFFF', isBrowser: false }
  }
  if (type === 'gsheet' || url.includes('docs.google.com/spreadsheets')) {
    return { icon: sheetsIcon, bgColor: '#EEFFF4', isBrowser: false }
  }
  if (type === 'video' || /\.(mp4|webm|m3u8)(\?|$|#)/i.test(url)) {
    return { icon: videoIcon, bgColor: '#F5F3FF', isBrowser: false }
  }
  if (url.includes('looker') || url.includes('lookerstudio.google.com')) {
    return { icon: lookerIcon, bgColor: '#FFFBEE', isBrowser: false }
  }
  if (url.includes('grafana')) {
    return { icon: grafanaIcon, bgColor: '#FFFAEE', isBrowser: false }
  }

  return { icon: browserIcon, bgColor: '#FFFDF5', isBrowser: true }
}

const getSafeFaviconSrc = (tab: PlaylistTab): string => {
  const rawFavicon = tab.faviconURL?.trim() || ''
  if (/^(https?:|data:)/i.test(rawFavicon)) {
    return rawFavicon
  }
  const rawUrl = tab.url?.trim() || ''
  if (!rawUrl) return ''
  try {
    const parsed = new URL(/^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`)
    return `https://www.google.com/s2/favicons?domain=${parsed.hostname}&sz=64`
  } catch {
    return ''
  }
}

interface PlayerOverlayScreenProps {
  playlistName: string
  tabs: PlaylistTab[]
  currentIndex: number
  currentTabName: string
  isPaused: boolean
  isNavigating: boolean
  onPause: () => void
  onResume: () => void
  onNext: () => void
  onPrev: () => void
  onExit: () => void
  onScroll: (deltaY: number) => void
  onSaveScroll: () => void
  onZoom: (factor: number) => void
  onSaveZoom: () => void
  onFullscreenToggle: () => void
  canScroll: boolean
  canZoom: boolean
  durationSeconds: number
  clockSyncActive?: boolean
  clockSyncSupported?: boolean
  onToggleClockSync?: () => void
}

export default function PlayerOverlayScreen({
  playlistName,
  tabs,
  currentIndex,
  currentTabName,
  isPaused,
  isNavigating,
  onPause,
  onResume,
  onNext,
  onPrev,
  onExit,
  onScroll,
  onSaveScroll,
  onZoom,
  onSaveZoom,
  onFullscreenToggle,
  canScroll,
  canZoom,
  durationSeconds,
  clockSyncActive = false,
  clockSyncSupported = false,
  onToggleClockSync
}: PlayerOverlayScreenProps) {
  const [isVisible, setIsVisible] = useState(false)
  const hideTimeoutRef = useRef<NodeJS.Timeout | null>(null)
  const ignoreMouseRef = useRef(0)

  // Use refs for callbacks to avoid re-adding event listeners constantly
  const callbacksRef = useRef({ onPause, onResume })
  useEffect(() => {
    callbacksRef.current = { onPause, onResume }
  }, [onPause, onResume])

  // Dropdown states
  const [activeDropdown, setActiveDropdown] = useState<'scroll' | 'zoom' | null>(null)
  const [toastMessage, setToastMessage] = useState<string | null>(null)

  const showToast = (message: string) => {
    setToastMessage(message)
    setTimeout(() => setToastMessage(null), 3000)
  }

  useEffect(() => {
    document.body.style.cursor = isVisible ? 'default' : 'none'
    return () => {
      document.body.style.cursor = ''
    }
  }, [isVisible])

  useEffect(() => {
    const handleActivity = () => {
      if (Date.now() < ignoreMouseRef.current) return

      setIsVisible(true)
      callbacksRef.current.onPause()

      if (hideTimeoutRef.current) clearTimeout(hideTimeoutRef.current)

      // If a dropdown is open, don't auto-hide
      if (activeDropdown) return

      hideTimeoutRef.current = setTimeout(() => {
        setIsVisible(false)
        callbacksRef.current.onResume()
      }, 3000)
    }

    window.addEventListener('mousemove', handleActivity)
    window.addEventListener('keydown', handleActivity)
    return () => {
      window.removeEventListener('mousemove', handleActivity)
      window.removeEventListener('keydown', handleActivity)
      if (hideTimeoutRef.current) clearTimeout(hideTimeoutRef.current)
    }
  }, [activeDropdown])

  // Arrow key navigation & Escape handling
  useEffect(() => {
    if (!isVisible) return

    const handleKeyDown = (e: KeyboardEvent) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        const active = document.activeElement;
        
        // If a dropdown is active, restrict navigation inside it
        const container = activeDropdown === 'scroll' || activeDropdown === 'zoom'
          ? document.querySelector('.relative.flex .absolute.right-full') // the open dropdown container
          : document.body;

        if (!container) return;

        const focusables = Array.from(
          container.querySelectorAll(
            'button:not([disabled]), input:not([disabled]), [tabindex="0"]:not([disabled])'
          )
        ) as HTMLElement[];

        if (focusables.length === 0) return;

        e.preventDefault();
        const currentIndex = focusables.indexOf(active as HTMLElement);
        let nextIndex = 0;

        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
          nextIndex = currentIndex === -1 ? 0 : (currentIndex + 1) % focusables.length;
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
          nextIndex = currentIndex === -1 ? focusables.length - 1 : (currentIndex - 1 + focusables.length) % focusables.length;
        }

        focusables[nextIndex].focus();
      } else if (e.key === 'Escape') {
        if (activeDropdown) {
          e.preventDefault();
          setActiveDropdown(null);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isVisible, activeDropdown]);

  // Auto-focus dropdown buttons when dropdown opens
  useEffect(() => {
    if (activeDropdown) {
      setTimeout(() => {
        const firstBtn = document.querySelector('.relative.flex .absolute.right-full button') as HTMLElement;
        if (firstBtn) firstBtn.focus();
      }, 50);
    }
  }, [activeDropdown]);

  const displayUrl = currentTabName.replace(/^https?:\/\/(www\.)?/, '')

  return (
    <>
      {!isVisible && (
        <div className="absolute inset-0 z-[60]" style={{ cursor: 'none', pointerEvents: 'auto' }} />
      )}
      <div
        className={`absolute top-[-1px] bottom-[-1px] left-[-1px] right-[-1px] z-50 pointer-events-none transition-opacity duration-500 ease-in-out border-[6px] border-[#E20029] ${isVisible ? 'opacity-100' : 'opacity-0'
          }`}
      >
        {/* Grey shadow top and bottom */}
        <div className="absolute top-0 left-0 right-0 h-24 bg-gradient-to-b from-black/35 to-transparent pointer-events-none" />
        <div className="absolute bottom-0 left-0 right-0 h-24 bg-gradient-to-t from-black/45 to-transparent pointer-events-none" />

        {toastMessage && (
          <div className="absolute top-16 left-1/2 -translate-x-1/2 mb-2 px-4 py-2 rounded-full bg-[#1e1e1e]/95 border border-white/10 text-white text-sm font-medium shadow-lg backdrop-blur-md animate-in fade-in slide-in-from-top-2 duration-300">
            {toastMessage}
          </div>
        )}

        {/* Top Center Controls (Red) */}
        <div className="absolute top-0 left-1/2 -translate-x-1/2 bg-[#E20029] text-white px-3 py-1.5 rounded-b-xl flex items-center gap-3 pointer-events-auto shadow-lg">
          {/* Left Inverse Curve */}
          <svg className="absolute top-0 -left-3 w-3 h-3 pointer-events-none" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M16 0V16C16 7.16344 8.83656 0 0 0H16Z" fill="#E20029" />
          </svg>
          {/* Right Inverse Curve */}
          <svg className="absolute top-0 -right-3 w-3 h-3 pointer-events-none" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M0 0V16C0 7.16344 7.16344 0 16 0H0Z" fill="#E20029" />
          </svg>

          <div className="flex items-center gap-2">
            <span className="text-xs font-medium">{isPaused ? 'Paused' : 'Playing'}</span>
          </div>

          <div className="w-px h-4 bg-white/30" />

          <div className="flex items-center gap-1.5">
            <button onClick={onPrev} disabled={isNavigating} className="p-1 hover:bg-white/20 rounded-md transition disabled:opacity-50 focus:ring-2 focus:ring-white focus:outline-none">
              <SkipBack className="h-3.5 w-3.5 fill-current" />
            </button>
            <button
              onClick={() => {
                if (isPaused) {
                  callbacksRef.current.onResume()

                  if (hideTimeoutRef.current) clearTimeout(hideTimeoutRef.current)
                  hideTimeoutRef.current = setTimeout(() => {
                    setIsVisible(false)
                  }, 3000)

                  ignoreMouseRef.current = Date.now() + 3000
                } else {
                  callbacksRef.current.onPause()
                }
              }}
              className="flex items-center justify-center gap-1.5 bg-[#DAFA51] hover:bg-[#EEFFA6] text-[#0A600D] px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors w-[150px] focus:ring-2 focus:ring-[#DAFA51] focus:outline-none"
            >
              {isPaused ? <Play className="h-3.5 w-3.5 fill-current" /> : <Pause className="h-3.5 w-3.5 fill-current" />}
              <span>{isPaused ? 'Resume playing' : 'Pause'}</span>
            </button>
            <button onClick={onNext} disabled={isNavigating} className="p-1 hover:bg-white/20 rounded-md transition disabled:opacity-50 focus:ring-2 focus:ring-white focus:outline-none">
              <SkipForward className="h-3.5 w-3.5 fill-current" />
            </button>
          </div>
        </div>

        {/* Top Right Close Button */}
        <button onClick={onExit} className="absolute top-2 right-4 pointer-events-auto text-white hover:bg-white/20 p-2 rounded-full transition-colors z-50 focus:ring-2 focus:ring-white focus:outline-none">
          <X className="h-7 w-7" strokeWidth={2.5} />
        </button>

        {/* Right Side Options (Centrally aligned) */}
        <div className="absolute right-4 top-1/2 -translate-y-1/2 pointer-events-auto flex flex-col gap-3 rounded-2xl bg-black/20 backdrop-blur-md p-2.5 shadow-2xl border border-white/10">

          {/* Scroll */}
          <div className="relative flex">
            <button
              onClick={() => canScroll && setActiveDropdown(activeDropdown === 'scroll' ? null : 'scroll')}
              title="Scroll Position"
              disabled={!canScroll}
              className={`flex h-10 w-10 items-center justify-center rounded-xl shadow-sm transition focus:ring-2 focus:ring-white focus:outline-none ${!canScroll
                ? 'opacity-40 cursor-not-allowed bg-white/50'
                : activeDropdown === 'scroll'
                  ? 'bg-gray-200 scale-105'
                  : 'bg-white hover:bg-gray-50 hover:scale-105 active:scale-95'
                }`}
            >
              <img src={scrollIcon} className="h-5 w-5" alt="Scroll" />
            </button>

            {activeDropdown === 'scroll' && canScroll && (
              <div className="absolute right-full top-1/2 -translate-y-1/2 mr-4 flex flex-col gap-2 rounded-2xl bg-black/60 backdrop-blur-xl border border-white/10 p-3 shadow-xl items-center w-32">
                <div className="flex gap-2">
                  <button
                    onClick={() => onScroll(-200)}
                    className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/95 hover:bg-white text-black shadow-md transition hover:scale-105 active:scale-95 focus:ring-2 focus:ring-white focus:outline-none"
                  >
                    <ArrowUp className="h-5 w-5" strokeWidth={2.5} />
                  </button>
                  <button
                    onClick={() => onScroll(200)}
                    className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/95 hover:bg-white text-black shadow-md transition hover:scale-105 active:scale-95 focus:ring-2 focus:ring-white focus:outline-none"
                  >
                    <ArrowDown className="h-5 w-5" strokeWidth={2.5} />
                  </button>
                </div>
                <button
                  onClick={() => {
                    onSaveScroll()
                    setActiveDropdown(null)
                    showToast("Scroll position saved!")
                  }}
                  className="w-full mt-1 py-1.5 rounded-lg bg-[#2a2a2a] hover:bg-black text-white text-xs font-bold transition shadow-md focus:ring-2 focus:ring-white focus:outline-none"
                >
                  Save Position
                </button>
              </div>
            )}
          </div>

          {/* Zoom */}
          <div className="relative flex">
            <button
              onClick={() => canZoom && setActiveDropdown(activeDropdown === 'zoom' ? null : 'zoom')}
              title="Zoom Level"
              disabled={!canZoom}
              className={`flex h-10 w-10 items-center justify-center rounded-xl shadow-sm transition focus:ring-2 focus:ring-white focus:outline-none ${!canZoom
                ? 'opacity-40 cursor-not-allowed bg-white/50'
                : activeDropdown === 'zoom'
                  ? 'bg-gray-200 scale-105'
                  : 'bg-white hover:bg-gray-50 hover:scale-105 active:scale-95'
                }`}
            >
              <img src={zoomIcon} className="h-5 w-5" alt="Zoom" />
            </button>

            {activeDropdown === 'zoom' && canZoom && (
              <div className="absolute right-full top-1/2 -translate-y-1/2 mr-4 flex flex-col gap-1.5 rounded-2xl bg-black/60 backdrop-blur-xl border border-white/10 p-2.5 shadow-xl w-32">
                {[
                  { label: '25%', value: 0.25 },
                  { label: '50%', value: 0.5 },
                  { label: '75%', value: 0.75 },
                  { label: '80%', value: 0.8 },
                  { label: '90%', value: 0.9 },
                  { label: '100%', value: 1.0 },
                  { label: '110%', value: 1.1 },
                  { label: '125%', value: 1.25 },
                  { label: '150%', value: 1.5 },
                  { label: '175%', value: 1.75 },
                  { label: '200%', value: 2.0 }
                ].map((opt) => (
                  <button
                    key={opt.value}
                    onClick={() => onZoom(opt.value)}
                    className="flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-sm font-medium text-white transition hover:bg-white/20 active:scale-95 focus:bg-white/20 focus:outline-none focus:ring-2 focus:ring-white"
                  >
                    <span>{opt.label}</span>
                  </button>
                ))}
                <button
                  onClick={() => {
                    onSaveZoom()
                    setActiveDropdown(null)
                    showToast("Zoom level saved!")
                  }}
                  className="w-full mt-1 py-1.5 rounded-lg bg-[#2a2a2a] hover:bg-black text-white text-xs font-bold transition shadow-md focus:ring-2 focus:ring-white focus:outline-none"
                >
                  Save Zoom
                </button>
              </div>
            )}
          </div>

          {/* Clock Sync (NTP multi-screen alignment) */}
          {onToggleClockSync && (
            <button
              onClick={() => {
                setActiveDropdown(null)
                onToggleClockSync()
                showToast(
                  clockSyncActive
                    ? 'Multi-screen clock sync disabled'
                    : 'Multi-screen clock sync enabled'
                )
              }}
              disabled={!clockSyncSupported}
              title={
                !clockSyncSupported
                  ? 'Clock sync unavailable (playlist contains an infinite slide)'
                  : clockSyncActive
                    ? 'Clock Sync: ON (aligned to wall clock)'
                    : 'Clock Sync: OFF'
              }
              className={`flex h-10 w-10 items-center justify-center rounded-xl shadow-sm transition focus:ring-2 focus:ring-white focus:outline-none ${
                !clockSyncSupported
                  ? 'opacity-40 cursor-not-allowed bg-white/50 text-black'
                  : clockSyncActive
                    ? 'bg-[#DAFA51] text-[#0A600D] hover:bg-[#EEFFA6] hover:scale-105 active:scale-95'
                    : 'bg-white text-black hover:bg-gray-50 hover:scale-105 active:scale-95'
              }`}
            >
              <Clock className="h-5 w-5" strokeWidth={2.5} />
            </button>
          )}

          {/* Fullscreen */}
          <button
            onClick={() => {
              setActiveDropdown(null)
              onFullscreenToggle()
            }}
            title="Fullscreen"
            className="flex h-10 w-10 items-center justify-center rounded-xl bg-white shadow-sm transition hover:bg-gray-50 hover:scale-105 active:scale-95 focus:ring-2 focus:ring-black focus:outline-none"
          >
            <Maximize className="h-5 w-5 text-black" strokeWidth={2.5} />
          </button>
        </div>

        {/* Bottom Center Tabs */}
        <div className="absolute bottom-6 left-1/2 -translate-x-1/2 max-w-[80%] min-w-[400px] pointer-events-auto flex flex-col gap-3 rounded-[24px] bg-black/20 backdrop-blur-lg p-4 shadow-2xl border border-white/10">
          <div className="flex justify-between items-center text-[clamp(12px,0.6vw,16px)] text-white font-medium px-2 gap-8 ">
            <span className="truncate flex-1 font-medium">{playlistName || 'Unknown Playlist'}</span>
            <span className="whitespace-nowrap font-medium text-white">
              {tabs.length} {tabs.length === 1 ? 'tab' : 'tabs'} • {(() => {
                const mins = Math.floor(durationSeconds / 60)
                const secs = durationSeconds % 60
                if (mins === 0) return `${secs}s`
                if (secs === 0) return `${mins}m`
                return `${mins}m ${secs}s`
              })()} duration
            </span>
          </div>

          <div className="w-full max-h-[25vh] overflow-y-auto py-3 pt-3 pb-0 [&::-webkit-scrollbar]:hidden">
            <div className="flex flex-wrap justify-center gap-[0.5vw] mx-auto py-2 px-1">
              {tabs.map((tab, i) => {
                const isActive = i === currentIndex;
                const isPast = i < currentIndex;
                const { icon, bgColor, isBrowser } = getTabVisual(tab)
                const faviconSrc = isBrowser ? getSafeFaviconSrc(tab) : ''
                return (
                  <div
                    key={i}
                    style={{ backgroundColor: bgColor }}
                    className={`my-1  flex-shrink-0 h-[clamp(2.25rem,2.5vw,4.25rem)] w-[clamp(2.25rem,2.5vw,4.25rem)] flex items-center justify-center rounded-[30%] transition-all duration-300 ${isActive
                      ? 'opacity-100 shadow-[0_0_0.8vw_rgba(0,0,0,0.5)] ring-[0.15vw] ring-[#66B10B] scale-110 z-10'
                      : isPast
                        ? 'opacity-90 hover:opacity-100'
                        : 'opacity-70 hover:opacity-90'
                      }`}
                  >
                    <div className="relative h-1/2 w-1/2 flex items-center justify-center">
                      <img src={icon} className="h-full w-full object-contain" alt={tab.type || 'tab'} />
                      {faviconSrc && (
                        <div className="absolute -bottom-[20%] -right-[20%] w-[90%] h-[90%] bg-white rounded-full flex items-center justify-center shadow-xs ">
                          <img
                            src={faviconSrc}
                            className="w-[90%] h-[90%] rounded-full object-contain"
                            alt="favicon"
                            onError={(e) => {
                              (e.currentTarget.parentElement as HTMLElement).style.display = 'none';
                            }}
                          />
                        </div>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      </div>
    </>
  )
}
