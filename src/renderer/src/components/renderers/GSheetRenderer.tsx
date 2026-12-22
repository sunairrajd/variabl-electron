import { PlaylistTab } from '@/stores/useAppStore'
import { useEffect, useRef, useState } from 'react'
import SlideUnavailableFallback from './SlideUnavailableFallback'

interface Props {
  tab: PlaylistTab
  isActive: boolean
  onReady: () => void
  onFail: () => void
}

export default function GSheetRenderer({ tab, onReady, onFail }: Props) {
  const onReadyRef = useRef(onReady)
  const onFailRef = useRef(onFail)
  const rawUrl = (tab.url || '').trim()
  const [loadFailed, setLoadFailed] = useState(!rawUrl)
  const [retryTick, setRetryTick] = useState(0)

  useEffect(() => {
    onReadyRef.current = onReady
    onFailRef.current = onFail
  }, [onReady, onFail])

  useEffect(() => {
    setLoadFailed(!rawUrl)
  }, [rawUrl])

  useEffect(() => {
    if (!loadFailed || !rawUrl) return
    const timer = setTimeout(() => {
      setLoadFailed(false)
      setRetryTick((t) => t + 1)
    }, 30_000)
    return () => clearTimeout(timer)
  }, [loadFailed, rawUrl])

  const handleLoad = () => {
    setLoadFailed(false)
    // Adding a slight delay to ensure the content is fully rendered before firing onReady
    setTimeout(() => {
      onReadyRef.current()
    }, 300)
  }

  const handleError = () => {
    setLoadFailed(true)
    onFailRef.current()
  }

  // Format the URL to embed cleanly (hide headers, chrome, etc.)
  let embedUrl = rawUrl
  try {
    const urlObj = new URL(embedUrl)
    if (embedUrl.includes('/pubhtml')) {
      urlObj.searchParams.set('widget', 'true')
      urlObj.searchParams.set('headers', 'false')
      urlObj.searchParams.set('chrome', 'false')
      embedUrl = urlObj.toString()
    } else if (urlObj.hostname.includes('docs.google.com') && /\/spreadsheets\/d\/[^/]+\/edit/.test(urlObj.pathname)) {
      urlObj.pathname = urlObj.pathname.replace(/\/edit.*$/, '/preview')
      embedUrl = urlObj.toString()
    }
  } catch {
    // if URL parsing fails, fall back to original
  }

  if (loadFailed || !embedUrl) {
    return (
      <SlideUnavailableFallback
        slideTitle={tab.title || 'Google Sheet'}
        fixHint="Check that this Google Sheet is published to the web and this device is online."
      />
    )
  }

  return (
    <div className="w-full h-full bg-white relative">
      <iframe
        key={`${embedUrl}-${retryTick}`}
        src={embedUrl}
        onLoad={handleLoad}
        onError={handleError}
        className="w-full h-full border-none"
        sandbox="allow-scripts allow-same-origin allow-popups"
      />
    </div>
  )
}
