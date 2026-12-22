import { PlaylistTab } from '@/stores/useAppStore'
import { useEffect, useRef, useState } from 'react'
import SlideUnavailableFallback from './SlideUnavailableFallback'

interface YouTubeTarget {
  videoId: string | null
  playlistId: string | null
  isLive: boolean
  isShorts: boolean
}

const VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/
const PLAYLIST_ID_RE = /^[a-zA-Z0-9_-]{10,64}$/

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
      isShorts: trimmed.toLowerCase().includes('/shorts/')
    }
  }
}

function buildEmbedUrl(target: YouTubeTarget, mute: boolean): string {
  const params = new URLSearchParams({
    autoplay: '1',
    mute: mute ? '1' : '0',
    controls: '0',
    disablekb: '1',
    fs: '0',
    iv_load_policy: '3',
    modestbranding: '1',
    rel: '0',
    playsinline: '1',
    cc_load_policy: '0',
    enablejsapi: '1'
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

  params.set('loop', '1')
  params.set('playlist', target.videoId!)
  return `https://www.youtube.com/embed/${target.videoId}?${params.toString()}`
}

const YOUTUBE_CLEAN_CSS = `
  .ytp-chrome-top,
  .ytp-chrome-bottom,
  .ytp-gradient-top,
  .ytp-gradient-bottom,
  .ytp-watermark,
  .ytp-title,
  .ytp-show-cards-title,
  .ytp-pause-overlay,
  .ytp-endscreen-content,
  .ytp-ce-element,
  .ytp-bezel,
  .ytp-bezel-text-hide,
  .ytp-cued-thumbnail-overlay,
  .ytp-large-play-button,
  .ytp-spinner {
    opacity: 0 !important;
    display: none !important;
    visibility: hidden !important;
    pointer-events: none !important;
  }
  html, body {
    background: #000 !important;
    overflow: hidden !important;
  }
`

interface Props {
  tab: PlaylistTab
  isActive: boolean
  isPaused?: boolean
  onFinish?: () => void
  onReady: () => void
  onFail: () => void
}

/**
 * Electron-native YouTube signage renderer powered by `<webview>`.
 *
 * Why `<webview>` instead of `<iframe origin="https://variabl.co">`:
 * - In packaged Electron (`file://`), an iframe's parent origin is `null`, so YouTube's
 *   embed script silently drops every `postMessage` `playVideo`/`pauseVideo` command.
 * - Inside `<webview>`, `executeJavaScript` runs in YouTube's own origin (`https://www.youtube.com`),
 *   giving direct control over `#movie_player` and `<video>` with reliable autoplay,
 *   clean restart from 0:00 on every rotation, and full CSS suppression of YouTube branding
 *   and pause overlays.
 */
export default function YouTubeRenderer({ tab, isActive, isPaused, onReady, onFail }: Props) {
  const target = parseYouTubeTarget(tab.url)
  const shouldMute = Boolean(tab.mute)
  const embedUrl = target ? buildEmbedUrl(target, shouldMute) : null

  const webviewRef = useRef<any>(null)
  const domReadyRef = useRef(false)
  const readyFiredRef = useRef(false)
  const isActiveRef = useRef(isActive)
  const isPausedRef = useRef(isPaused)
  const shouldMuteRef = useRef(shouldMute)
  const isLiveRef = useRef(Boolean(target?.isLive))
  const hasPlaylistRef = useRef(Boolean(target?.playlistId))
  const onReadyRef = useRef(onReady)
  const onFailRef = useRef(onFail)

  const [curtainHidden, setCurtainHidden] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [retryTick, setRetryTick] = useState(0)

  useEffect(() => {
    isActiveRef.current = isActive
    isPausedRef.current = isPaused
    shouldMuteRef.current = shouldMute
    isLiveRef.current = Boolean(target?.isLive)
    hasPlaylistRef.current = Boolean(target?.playlistId)
    onReadyRef.current = onReady
    onFailRef.current = onFail
  }, [isActive, isPaused, shouldMute, target?.isLive, target?.playlistId, onReady, onFail])

  const syncPlaybackState = (restartFromStart: boolean) => {
    const wv = webviewRef.current
    if (!wv || !domReadyRef.current) return

    const active = isActiveRef.current && !isPausedRef.current
    const mute = shouldMuteRef.current
    const restart = restartFromStart && !isLiveRef.current && !hasPlaylistRef.current

    const script = active
      ? `(function() {
          try {
            var p = document.getElementById('movie_player');
            var v = document.querySelector('video');
            if (p) {
              if (${mute}) { if (p.mute) p.mute(); } else { if (p.unMute) p.unMute(); }
              if (${restart} && p.seekTo) {
                var ct = p.getCurrentTime ? p.getCurrentTime() : 0;
                if (ct > 0.25) p.seekTo(0, true);
              }
              if (p.playVideo) p.playVideo();
            }
            if (v) {
              v.muted = ${mute};
              if (${restart} && v.currentTime > 0.25) {
                try { v.currentTime = 0; } catch (e) {}
              }
              var pr = v.play();
              if (pr && pr.catch) {
                pr.catch(function() {
                  v.muted = true;
                  v.play().catch(function() {});
                });
              }
            }
            var btn = document.querySelector('.ytp-large-play-button');
            if (btn && v && v.paused) btn.click();
          } catch (e) {}
        })();`
      : `(function() {
          try {
            var p = document.getElementById('movie_player');
            var v = document.querySelector('video');
            if (p) {
              if (p.mute) p.mute();
              if (${!isLiveRef.current && !hasPlaylistRef.current} && p.seekTo) {
                try { p.seekTo(0, true); } catch (e) {}
              }
              if (p.pauseVideo) p.pauseVideo();
            }
            if (v) {
              v.pause();
              if (${!isLiveRef.current && !hasPlaylistRef.current}) {
                try { v.currentTime = 0; } catch (e) {}
              }
            }
          } catch (e) {}
        })();`

    try {
      wv.executeJavaScript(script).catch(() => {})
    } catch {
      // ignore while webview is attaching
    }
  }

  // Bind webview lifecycle listeners once per mount/retry
  useEffect(() => {
    const wv = webviewRef.current
    if (!wv || !embedUrl) return

    domReadyRef.current = false
    readyFiredRef.current = false
    setCurtainHidden(false)

    const onDomReady = () => {
      domReadyRef.current = true
      setLoadFailed(false)
      try {
        wv.insertCSS(YOUTUBE_CLEAN_CSS).catch(() => {})
      } catch {
        // ignore
      }
      if (!readyFiredRef.current) {
        readyFiredRef.current = true
        onReadyRef.current()
      }
      syncPlaybackState(true)
      // Second nudge once YouTube's internal player finishes initializing
      setTimeout(() => syncPlaybackState(false), 600)
    }

    const onFailLoad = (ev: any) => {
      if (ev?.errorCode === -3 || ev?.isMainFrame === false) return
      setLoadFailed(true)
      if (!readyFiredRef.current) {
        readyFiredRef.current = true
        onFailRef.current()
      }
    }

    wv.addEventListener('dom-ready', onDomReady)
    wv.addEventListener('did-fail-load', onFailLoad)

    const readyFallback = setTimeout(() => {
      if (!readyFiredRef.current) {
        readyFiredRef.current = true
        onReadyRef.current()
      }
    }, 3500)

    return () => {
      clearTimeout(readyFallback)
      wv.removeEventListener('dom-ready', onDomReady)
      wv.removeEventListener('did-fail-load', onFailLoad)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [embedUrl, retryTick])

  // Auto-retry after 30s if network load failed
  useEffect(() => {
    if (!loadFailed) return
    const timer = setTimeout(() => {
      setLoadFailed(false)
      setRetryTick((t) => t + 1)
    }, 30_000)
    return () => clearTimeout(timer)
  }, [loadFailed])

  // Drive Play/Pause/Restart whenever active or paused state changes + watch for playing frames
  useEffect(() => {
    if (!isActive || isPaused) {
      setCurtainHidden(false)
      syncPlaybackState(false)
      return
    }

    syncPlaybackState(true)
    const nudge1 = setTimeout(() => syncPlaybackState(false), 500)
    const nudge2 = setTimeout(() => syncPlaybackState(false), 1400)

    // Poll until video is actually advancing frames, then lift curtain smoothly
    let revealed = false
    const checkPlaying = setInterval(async () => {
      const wv = webviewRef.current
      if (!wv || !domReadyRef.current || revealed) return
      try {
        const playing = await wv.executeJavaScript(`
          (function() {
            var v = document.querySelector('video');
            var p = document.getElementById('movie_player');
            var st = p && p.getPlayerState ? p.getPlayerState() : -1;
            return Boolean(st === 1 || (v && !v.paused && v.readyState >= 2));
          })();
        `)
        if (playing) {
          revealed = true
          setTimeout(() => {
            if (isActiveRef.current && !isPausedRef.current) {
              setCurtainHidden(true)
            }
          }, 250)
          clearInterval(checkPlaying)
        }
      } catch {
        // ignore
      }
    }, 250)

    const fallbackReveal = setTimeout(() => {
      if (!revealed && isActiveRef.current && !isPausedRef.current) {
        revealed = true
        setCurtainHidden(true)
      }
    }, 2400)

    return () => {
      clearTimeout(nudge1)
      clearTimeout(nudge2)
      clearTimeout(fallbackReveal)
      clearInterval(checkPlaying)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive, isPaused, shouldMute, embedUrl, retryTick])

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
      <webview
        key={`${embedUrl}-${retryTick}`}
        ref={webviewRef}
        src={embedUrl}
        className="w-full h-full bg-black pointer-events-none"
      />
      {/* Black curtain masks initial thumbnail/spinner until frames begin playing */}
      <div
        className={`absolute inset-0 bg-black pointer-events-none z-10 transition-opacity duration-300 ${
          curtainHidden && isActive && !isPaused ? 'opacity-0' : 'opacity-100'
        }`}
      />
    </div>
  )
}
