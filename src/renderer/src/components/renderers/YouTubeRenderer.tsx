import { PlaylistTab } from '@/stores/useAppStore'
import { useEffect, useState, useRef } from 'react'
import SlideUnavailableFallback from './SlideUnavailableFallback'

interface YouTubeTarget {
  videoId: string | null
  playlistId: string | null
  isLive: boolean
  isShorts: boolean
}

const VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/
const PLAYLIST_ID_RE = /^[a-zA-Z0-9_-]{10,64}$/

// Do not export this function to avoid Vite Fast Refresh crashes
function parseYouTubeTarget(rawUrl: string): YouTubeTarget | null {
  if (!rawUrl || !rawUrl.trim()) return null
  const trimmed = rawUrl.trim()
  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`

  try {
    const parsed = new URL(withProtocol)
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
    const rawList = parsed.searchParams.get('list')?.trim() || null
    const playlistId = rawList && PLAYLIST_ID_RE.test(rawList) ? rawList : null

    let videoId: string | null = null
    let isLive = false
    let isShorts = false

    if (host === 'youtu.be') {
      const seg = parsed.pathname.split('/').filter(Boolean)[0] || ''
      if (VIDEO_ID_RE.test(seg)) videoId = seg
    } else {
      const segments = parsed.pathname.split('/').filter(Boolean)
      const first = segments[0]?.toLowerCase() || ''
      const second = segments[1] || ''

      if (first === 'shorts' && VIDEO_ID_RE.test(second)) {
        videoId = second
        isShorts = true
      } else if (first === 'live' && VIDEO_ID_RE.test(second)) {
        videoId = second
        isLive = true
      } else if ((first === 'embed' || first === 'v') && VIDEO_ID_RE.test(second)) {
        videoId = second
      } else {
        const vParam = parsed.searchParams.get('v')?.trim() || ''
        if (VIDEO_ID_RE.test(vParam)) videoId = vParam
      }
    }

    if (!videoId && !playlistId) return null
    return { videoId, playlistId, isLive, isShorts }
  } catch {
    const match = trimmed.match(/(?:youtu\.be\/|v\/|u\/\w\/|embed\/|shorts\/|live\/|watch\?v=|&v=)([a-zA-Z0-9_-]{11})/)
    const listMatch = trimmed.match(/[?&]list=([a-zA-Z0-9_-]{10,64})/)
    const videoId = match?.[1] || null
    const playlistId = listMatch?.[1] || null
    if (!videoId && !playlistId) return null
    return {
      videoId,
      playlistId,
      isLive: trimmed.toLowerCase().includes('/live/'),
      isShorts: trimmed.toLowerCase().includes('/shorts/'),
    }
  }
}

function buildCleanEmbedUrl(target: YouTubeTarget, mute: boolean): string {
  const params = new URLSearchParams({
    autoplay: '0',
    mute: mute ? '1' : '0',
    controls: '0',
    disablekb: '1',
    fs: '0',
    iv_load_policy: '3',
    modestbranding: '1',
    rel: '0',
    playsinline: '1',
    cc_load_policy: '0',
    enablejsapi: '1',
    origin: 'https://variabl.co',
  })

  if (target.playlistId && !target.videoId) {
    params.set('listType', 'playlist')
    params.set('list', target.playlistId)
    params.set('loop', '1')
    return `https://www.youtube.com/embed/videoseries?${params.toString()}`
  }

  if (target.videoId && target.playlistId) {
    params.set('listType', 'playlist')
    params.set('list', target.playlistId)
    params.set('loop', '1')
    return `https://www.youtube.com/embed/${target.videoId}?${params.toString()}`
  }

  return `https://www.youtube.com/embed/${target.videoId}?${params.toString()}`
}

interface Props {
  tab: PlaylistTab
  isActive: boolean
  isPaused?: boolean
  onFinish?: () => void
  onReady: () => void
  onFail: () => void
}

export default function YouTubeRenderer({ tab, isActive, isPaused, onFinish, onReady, onFail }: Props) {
  const target = parseYouTubeTarget(tab.url)
  const [hasBeenActive, setHasBeenActive] = useState(false)
  const [curtainHidden, setCurtainHidden] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [retryTick, setRetryTick] = useState(0)
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const readyFiredRef = useRef(false)
  const revealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const fallbackRevealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const onReadyRef = useRef(onReady)
  const onFailRef = useRef(onFail)
  const onFinishRef = useRef(onFinish)

  useEffect(() => {
    onReadyRef.current = onReady
    onFailRef.current = onFail
    onFinishRef.current = onFinish
  }, [onReady, onFail, onFinish])

  useEffect(() => {
    if (isActive) setHasBeenActive(true)
  }, [isActive])

  const isPausedRef = useRef(isPaused)
  useEffect(() => {
    isPausedRef.current = isPaused
  }, [isPaused])

  // CRITICAL: Construct the iframe URL manually with origin=https://variabl.co
  // so it matches Electron's Referer/Origin header spoofing and avoids Error 153 / 403.
  const embedUrl = target ? buildCleanEmbedUrl(target, Boolean(tab.mute)) : null

  const clearTimers = () => {
    if (revealTimerRef.current) {
      clearTimeout(revealTimerRef.current)
      revealTimerRef.current = null
    }
    if (fallbackRevealTimerRef.current) {
      clearTimeout(fallbackRevealTimerRef.current)
      fallbackRevealTimerRef.current = null
    }
  }

  const revealCurtainSoon = () => {
    if (revealTimerRef.current) clearTimeout(revealTimerRef.current)
    // Allow 450ms after PLAYING so YouTube's initial title text finishes fading behind the black curtain
    revealTimerRef.current = setTimeout(() => {
      if (!isPausedRef.current) {
        setCurtainHidden(true)
      }
    }, 450)
  }

  const hideBehindCurtain = () => {
    clearTimers()
    setCurtainHidden(false)
  }

  const postCommand = (func: string, args: unknown[] = []) => {
    const iframe = iframeRef.current
    if (!iframe?.contentWindow) return
    try {
      iframe.contentWindow.postMessage(
        JSON.stringify({ event: 'command', func, args }),
        '*'
      )
    } catch {
      // ignore
    }
  }

  const handleLoad = () => {
    if (!readyFiredRef.current) {
      readyFiredRef.current = true
      setTimeout(() => onReadyRef.current(), 500)
    }
    const iframe = iframeRef.current
    if (iframe?.contentWindow) {
      try {
        iframe.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: 1 }), '*')
      } catch {
        // ignore
      }
    }
  }

  const handleError = () => {
    setLoadFailed(true)
    if (!readyFiredRef.current) {
      readyFiredRef.current = true
      onFailRef.current()
    }
  }

  useEffect(() => {
    if (!loadFailed) return
    const timer = setTimeout(() => {
      setLoadFailed(false)
      setRetryTick((t) => t + 1)
    }, 30_000)
    return () => clearTimeout(timer)
  }, [loadFailed])

  // Fallback timeout in case iframe onload never fires
  useEffect(() => {
    readyFiredRef.current = false
    setLoadFailed(false)
    hideBehindCurtain()
    const timeout = setTimeout(() => {
      if (!readyFiredRef.current) {
        readyFiredRef.current = true
        onReadyRef.current()
      }
    }, 5000)
    return () => {
      clearTimeout(timeout)
      clearTimers()
    }
  }, [embedUrl, retryTick])

  // Handle Play/Pause via postMessage + curtain masking
  useEffect(() => {
    if (!isActive || isPaused) {
      hideBehindCurtain()
      postCommand('pauseVideo')
      return
    }

    if (tab.mute) {
      postCommand('mute')
    }
    postCommand('playVideo')

    // Safety fallback: if YouTube doesn't emit onStateChange(1) within 2.2s, try muted playback and reveal
    fallbackRevealTimerRef.current = setTimeout(() => {
      if (!isPausedRef.current) {
        postCommand('mute')
        postCommand('playVideo')
        setCurtainHidden(true)
      }
    }, 2200)

    return () => clearTimers()
  }, [isPaused, isActive, tab.mute])

  // Listen for YouTube player state changes to cleanly lift curtain on PLAYING & re-mask on ENDED
  useEffect(() => {
    if (!isActive) return

    const handleMessage = (event: MessageEvent) => {
      if (!event.origin.includes('youtube.com')) return

      try {
        const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data
        if (data?.event === 'onReady' || data?.event === 'initialDelivery') {
          if (isActive && !isPausedRef.current) {
            if (tab.mute) postCommand('mute')
            postCommand('playVideo')
          }
        } else if (data?.event === 'onStateChange') {
          const state = data?.info
          if (state === 1) {
            // PLAYING
            if (fallbackRevealTimerRef.current) {
              clearTimeout(fallbackRevealTimerRef.current)
              fallbackRevealTimerRef.current = null
            }
            revealCurtainSoon()
          } else if (state === 0) {
            // ENDED: mask immediately so "More videos" shelf never flashes
            hideBehindCurtain()
            if (!target?.playlistId) {
              onFinishRef.current?.()
            }
          } else if (state === 2 && isPausedRef.current) {
            hideBehindCurtain()
          }
        } else if (data?.event === 'onError') {
          setLoadFailed(true)
          onFailRef.current()
        }
      } catch {
        // ignore
      }
    }

    window.addEventListener('message', handleMessage)

    const iframe = iframeRef.current
    if (iframe?.contentWindow) {
      setTimeout(() => {
        try {
          iframe.contentWindow!.postMessage(
            JSON.stringify({ event: 'listening', id: 1 }),
            '*'
          )
        } catch {
          // ignore
        }
      }, 600)
    }

    return () => window.removeEventListener('message', handleMessage)
  }, [isActive, tab.mute, target?.playlistId])

  if (!target || !embedUrl || loadFailed) {
    return (
      <SlideUnavailableFallback
        slideTitle={tab.title || 'YouTube'}
        fixHint="Check that the YouTube link is public, allows embedding, and this device is online."
      />
    )
  }

  return (
    <div className="w-full h-full bg-black relative overflow-hidden select-none">
      {/* Vertical overscan clips YouTube's top title/channel bar and bottom logo completely off-screen */}
      <div
        className={`absolute inset-x-0 pointer-events-none transition-opacity duration-500 ${
          isActive || hasBeenActive ? 'opacity-100' : 'opacity-0'
        }`}
        style={{
          top: '-120px',
          height: 'calc(100% + 240px)',
        }}
      >
        <iframe
          key={`${embedUrl}-${retryTick}`}
          ref={iframeRef}
          src={embedUrl}
          onLoad={handleLoad}
          onError={handleError}
          allow="autoplay; encrypted-media; fullscreen"
          className="w-full h-full border-0 block pointer-events-none"
        />
      </div>

      {/* Black reveal curtain hides thumbnails, red play buttons, title fade-ins, and end-screen shelves */}
      <div
        className={`absolute inset-0 bg-black pointer-events-none z-10 transition-opacity duration-300 ${
          curtainHidden && isActive && !isPaused ? 'opacity-0' : 'opacity-100'
        }`}
      />
    </div>
  )
}
