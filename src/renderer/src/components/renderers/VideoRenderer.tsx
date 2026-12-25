import { PlaylistTab } from '@/stores/useAppStore'
import { useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import SlideUnavailableFallback from './SlideUnavailableFallback'

interface Props {
  tab: PlaylistTab
  isActive: boolean
  isPaused?: boolean
  syncOffsetMs?: number
  syncOffsetCapturedAt?: number
  onFinish?: () => void
  onReady: () => void
  onFail: () => void
}

/**
 * Local-disk cached HTML5 MP4 video renderer for Electron signage.
 *
 * - Prefetches and stores the MP4 once in Electron's local `userData/media-cache` directory.
 * - Streams directly from local SSD via `variabl-media://local/<sha256>.mp4` with Range support
 *   so playback starts instantaneously with zero network buffering.
 */
export default function VideoRenderer({
  tab,
  isActive,
  isPaused,
  syncOffsetMs,
  syncOffsetCapturedAt,
  onFinish,
  onReady,
  onFail
}: Props) {
  void onFinish
  const rawUrl = (tab.url || '').trim()
  const fit = tab.scale === 'fill' ? 'fill' : 'fit'
  const bgColor = tab.backgroundColor || '#000000'
  const muted = tab.mute !== false

  const [playbackUrl, setPlaybackUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [retryTick, setRetryTick] = useState(0)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const appliedSyncKeyRef = useRef<string | null>(null)

  const applyClockSyncSeek = (el: HTMLVideoElement) => {
    if (!syncOffsetMs || syncOffsetMs < 500) return
    if (!Number.isFinite(el.duration) || el.duration <= 0) return
    const syncKey = `${syncOffsetCapturedAt ?? 0}:${syncOffsetMs}`
    if (appliedSyncKeyRef.current === syncKey) return
    const elapsedMs = syncOffsetCapturedAt ? Math.max(0, Date.now() - syncOffsetCapturedAt) : 0
    const targetSec = ((syncOffsetMs + elapsedMs) / 1000) % el.duration
    if (Math.abs(el.currentTime - targetSec) > 0.75) {
      try {
        el.currentTime = targetSec
      } catch {
        // ignore seek errors before buffered metadata
      }
    }
    appliedSyncKeyRef.current = syncKey
  }

  useEffect(() => {
    if (!error) return
    const timer = setTimeout(() => setRetryTick((t) => t + 1), 30_000)
    return () => clearTimeout(timer)
  }, [error])

  useEffect(() => {
    let cancelled = false
    setError(null)

    const resolveLocalVideo = async () => {
      if (!rawUrl) {
        setError('No video URL configured for this slide.')
        onFail()
        return
      }

      if (typeof window !== 'undefined' && window.electronAPI?.invoke) {
        try {
          const res = await window.electronAPI.invoke('cache-media-video', rawUrl)
          if (!cancelled) {
            setPlaybackUrl(res.url)
          }
          return
        } catch (err) {
          console.warn('[VideoRenderer] Local cache failed, falling back to direct stream:', err)
        }
      }

      if (!cancelled) {
        setPlaybackUrl(rawUrl)
      }
    }

    resolveLocalVideo()

    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawUrl, retryTick])

  useEffect(() => {
    const el = videoRef.current
    if (!el || !playbackUrl) return

    el.muted = muted
    if (isActive && !isPaused) {
      if (el.ended) {
        el.currentTime = 0
      }
      if (el.readyState >= 1) {
        applyClockSyncSeek(el)
      }
      el.play().catch((err) => {
        console.warn('[VideoRenderer] Autoplay retry muted:', err)
        el.muted = true
        el.play().catch(() => {})
      })
    } else {
      el.pause()
      if (!isActive) {
        appliedSyncKeyRef.current = null
        try {
          el.currentTime = 0
        } catch {
          // ignore if metadata not loaded yet
        }
      }
    }
  }, [isActive, isPaused, muted, playbackUrl, syncOffsetMs, syncOffsetCapturedAt])

  return (
    <div
      className="w-full h-full overflow-hidden flex items-center justify-center relative"
      style={{ backgroundColor: bgColor }}
    >
      {error ? (
        <SlideUnavailableFallback
          slideTitle={tab.title || 'Video'}
          fixHint="Check that this MP4 file is valid in your Variabl Media Library and this device is online."
        />
      ) : playbackUrl ? (
        <video
          ref={videoRef}
          key={`${playbackUrl}-${retryTick}`}
          src={playbackUrl}
          playsInline
          loop
          preload="auto"
          muted={muted}
          onLoadedMetadata={() => {
            const el = videoRef.current
            if (el && isActive && !isPaused) {
              applyClockSyncSeek(el)
            }
          }}
          onCanPlay={() => {
            setError(null)
            onReady()
          }}
          onError={() => {
            setError('Unable to play this MP4 video.')
            onFail()
          }}
          className={fit === 'fill' ? 'w-full h-full object-cover' : 'w-full h-full object-contain'}
        />
      ) : (
        <div className="flex flex-col items-center gap-3 text-white/80">
          <Loader2 className="w-8 h-8 animate-spin text-[#DAFA51]" />
          <span className="text-sm">Caching video locally…</span>
        </div>
      )}
    </div>
  )
}
