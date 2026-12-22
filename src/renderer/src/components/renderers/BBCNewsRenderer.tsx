import { PlaylistTab } from '@/stores/useAppStore'
import { useEffect, useRef, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import SlideUnavailableFallback from './SlideUnavailableFallback'

interface BBCNewsArticle {
  title: string
  description: string
  link: string
  publishedAtMs: number | null
  imageUrl: string | null
}

interface Props {
  tab: PlaylistTab
  isActive: boolean
  isPaused?: boolean
  onReady: () => void
  onFail: () => void
}

interface BBCThemePalette {
  bg: string
  headline: string
  body: string
  meta: string
  category: string
  logoBlockBg: string
  logoBlockText: string
  logoNewsText: string
}

function resolvePalette(theme?: string): BBCThemePalette {
  switch ((theme || 'white').toLowerCase()) {
    case 'red':
      return {
        bg: '#B80000',
        headline: '#FFFFFF',
        body: 'rgba(255,255,255,0.92)',
        meta: 'rgba(255,255,255,0.74)',
        category: '#FFFFFF',
        logoBlockBg: '#FFFFFF',
        logoBlockText: '#B80000',
        logoNewsText: '#FFFFFF'
      }
    case 'dark':
      return {
        bg: '#111113',
        headline: '#FFFFFF',
        body: '#D4D4D8',
        meta: '#A1A1AA',
        category: '#EF4444',
        logoBlockBg: '#FFFFFF',
        logoBlockText: '#111113',
        logoNewsText: '#FFFFFF'
      }
    case 'slate':
      return {
        bg: '#0F172A',
        headline: '#F8FAFC',
        body: '#CBD5E1',
        meta: '#94A3B8',
        category: '#F87171',
        logoBlockBg: '#FFFFFF',
        logoBlockText: '#0F172A',
        logoNewsText: '#F8FAFC'
      }
    default:
      return {
        bg: '#FFFFFF',
        headline: '#B80000',
        body: '#141414',
        meta: '#71717A',
        category: '#141414',
        logoBlockBg: '#141414',
        logoBlockText: '#FFFFFF',
        logoNewsText: '#141414'
      }
  }
}

function formatRelativeTime(publishedAtMs: number | null): string {
  if (!publishedAtMs) return 'Live'
  const diffSec = Math.max(0, Math.floor((Date.now() - publishedAtMs) / 1000))
  if (diffSec < 60) return 'Just now'
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin} ${diffMin === 1 ? 'minute' : 'minutes'} ago`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr} ${diffHr === 1 ? 'hour' : 'hours'} ago`
  const diffDay = Math.floor(diffHr / 24)
  return `${diffDay} ${diffDay === 1 ? 'day' : 'days'} ago`
}

export default function BBCNewsRenderer({ tab, isActive, isPaused, onReady }: Props) {
  const cfg = tab.bbcNews || {}
  const feedId = cfg.feed || 'world'
  const feedName = cfg.feedName || 'World News'
  const feedUrl = cfg.feedUrl || tab.url || 'https://feeds.bbci.co.uk/news/world/rss.xml'
  const headlineDurationSec = Math.min(120, Math.max(3, cfg.headlineDuration || 10))
  const transitionSpeed = (cfg.transitionSpeed || 'instant').toLowerCase()
  const showImages = Boolean(cfg.showImages)
  const showQrCode = Boolean(cfg.showQrCode)
  const palette = resolvePalette(cfg.theme)

  const [articles, setArticles] = useState<BBCNewsArticle[]>([])
  const [activeIndex, setActiveIndex] = useState(0)
  const [isLoading, setIsLoading] = useState(true)
  const [isPortrait, setIsPortrait] = useState(false)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const onReadyRef = useRef(onReady)

  useEffect(() => {
    onReadyRef.current = onReady
  }, [onReady])

  useEffect(() => {
    onReadyRef.current()
  }, [feedId, feedUrl])

  useEffect(() => {
    const el = containerRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const updateOrientation = () => {
      setIsPortrait(el.clientHeight > el.clientWidth)
    }
    updateOrientation()
    const obs = new ResizeObserver(updateOrientation)
    obs.observe(el)
    return () => obs.disconnect()
  }, [])

  // Fetch & periodically refresh BBC RSS feed via Electron main process (no CORS)
  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | null = null

    const loadFeed = async () => {
      try {
        const res = await window.electronAPI.invoke('fetch-bbc-rss', feedId, feedUrl)
        if (!cancelled) {
          const list = res?.articles || []
          if (list.length > 0) {
            setArticles(list)
          }
          setIsLoading(false)
          timer = setTimeout(loadFeed, list.length === 0 ? 45_000 : 5 * 60 * 1000)
        }
      } catch (err) {
        console.warn('[BBCNewsRenderer] RSS fetch failed:', err)
        if (!cancelled) {
          setIsLoading(false)
          timer = setTimeout(loadFeed, 45_000)
        }
      }
    }

    loadFeed()
    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }
  }, [feedId, feedUrl])

  // Rotate headlines on configured headlineDuration while active
  useEffect(() => {
    if (!isActive || isPaused || articles.length <= 1) return
    const timer = setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % articles.length)
    }, headlineDurationSec * 1000)
    return () => clearInterval(timer)
  }, [isActive, isPaused, articles.length, headlineDurationSec])

  const currentArticle = articles.length > 0 ? articles[activeIndex % articles.length] : null

  if (!isLoading && !currentArticle) {
    return (
      <SlideUnavailableFallback
        slideTitle={tab.title || feedName || 'BBC News'}
        fixHint="Check your internet connection — BBC News headlines will refresh automatically once reachable."
      />
    )
  }

  const transitionClass =
    transitionSpeed === 'smooth'
      ? 'transition-opacity duration-500'
      : transitionSpeed === 'fast'
        ? 'transition-opacity duration-200'
        : ''

  const hasImage = showImages && Boolean(currentArticle?.imageUrl)

  return (
    <div
      ref={containerRef}
      className="w-full h-full flex flex-col justify-between overflow-hidden select-none"
      style={{
        backgroundColor: palette.bg,
        padding: 'clamp(24px, 6.2vmin, 64px)'
      }}
    >
      {/* Top: [B][B][C] NEWS wordmark */}
      <div className="flex items-center shrink-0">
        <div className="flex items-center gap-[clamp(3px,0.7vmin,7px)]">
          {['B', 'B', 'C'].map((ch, i) => (
            <span
              key={i}
              className="inline-flex items-center justify-center font-bold leading-none"
              style={{
                width: 'clamp(22px, 4vmin, 38px)',
                height: 'clamp(22px, 4vmin, 38px)',
                fontSize: 'clamp(14px, 2.5vmin, 24px)',
                backgroundColor: palette.logoBlockBg,
                color: palette.logoBlockText
              }}
            >
              {ch}
            </span>
          ))}
        </div>
        <span
          className="font-semibold tracking-[0.06em] leading-none"
          style={{
            marginLeft: 'clamp(6px, 0.9vmin, 12px)',
            fontSize: 'clamp(16px, 2.9vmin, 28px)',
            color: palette.logoNewsText
          }}
        >
          NEWS
        </span>
      </div>

      {/* Center: Article headline & description */}
      <div className={`flex-1 min-h-0 flex items-center py-[clamp(12px,2vmin,24px)] ${transitionClass}`}>
        {!currentArticle ? (
          <p
            className="font-medium"
            style={{ color: palette.meta, fontSize: 'clamp(18px, 3.6vmin, 32px)' }}
          >
            Loading {feedName}…
          </p>
        ) : isPortrait ? (
          <div className="w-full flex flex-col gap-[clamp(14px,2.8vmin,28px)]">
            {hasImage && (
              <img
                src={currentArticle.imageUrl!}
                alt=""
                className="w-full aspect-video object-cover rounded-xl"
              />
            )}
            <h1
              className="font-bold tracking-tight line-clamp-5"
              style={{
                color: palette.headline,
                fontSize: 'clamp(26px, 7.2vmin, 60px)',
                lineHeight: 1.12
              }}
            >
              {currentArticle.title}
            </h1>
            {currentArticle.description && (
              <p
                className="font-medium line-clamp-5"
                style={{
                  color: palette.body,
                  fontSize: 'clamp(16px, 4.2vmin, 34px)',
                  lineHeight: 1.4
                }}
              >
                {currentArticle.description}
              </p>
            )}
          </div>
        ) : hasImage ? (
          <div className="w-full h-full grid grid-cols-[1.15fr_0.95fr] gap-[clamp(20px,4.5vw,56px)] items-center">
            <div className="flex flex-col gap-[clamp(10px,2.2vh,22px)]">
              <h1
                className="font-bold tracking-tight line-clamp-4"
                style={{
                  color: palette.headline,
                  fontSize: 'clamp(28px, 6.8vmin, 58px)',
                  lineHeight: 1.12
                }}
              >
                {currentArticle.title}
              </h1>
              {currentArticle.description && (
                <p
                  className="font-normal line-clamp-4"
                  style={{
                    color: palette.body,
                    fontSize: 'clamp(16px, 3.6vmin, 30px)',
                    lineHeight: 1.4
                  }}
                >
                  {currentArticle.description}
                </p>
              )}
            </div>
            <img
              src={currentArticle.imageUrl!}
              alt=""
              className="w-full max-h-[78%] aspect-video object-cover rounded-xl"
            />
          </div>
        ) : (
          <div className="w-full grid grid-cols-[1.35fr_0.9fr] gap-[clamp(20px,4.8vw,64px)] items-center">
            <h1
              className="font-bold tracking-tight line-clamp-5"
              style={{
                color: palette.headline,
                fontSize: 'clamp(30px, 8.2vmin, 68px)',
                lineHeight: 1.1
              }}
            >
              {currentArticle.title}
            </h1>
            <p
              className="font-medium line-clamp-6"
              style={{
                color: palette.body,
                fontSize: 'clamp(18px, 4.2vmin, 36px)',
                lineHeight: 1.38
              }}
            >
              {currentArticle.description}
            </p>
          </div>
        )}
      </div>

      {/* Bottom: Feed category, timestamp, and optional QR code */}
      <div className="flex items-end justify-between shrink-0">
        <div className="flex items-center gap-[clamp(10px,2vw,24px)]">
          <span
            className="font-semibold"
            style={{ color: palette.category, fontSize: 'clamp(13px, 2.3vmin, 20px)' }}
          >
            {feedName}
          </span>
          {currentArticle && (
            <span style={{ color: palette.meta, fontSize: 'clamp(13px, 2.3vmin, 20px)' }}>
              {formatRelativeTime(currentArticle.publishedAtMs)}
            </span>
          )}
        </div>

        {showQrCode && currentArticle && (
          <div className="bg-white p-2 rounded-lg border border-black/10">
            <QRCodeSVG value={currentArticle.link} size={76} />
          </div>
        )}
      </div>
    </div>
  )
}
