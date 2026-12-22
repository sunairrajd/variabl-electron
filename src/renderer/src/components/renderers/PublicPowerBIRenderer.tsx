import { PlaylistTab } from '@/stores/useAppStore'
import { useEffect, useRef, useState } from 'react'
import SlideUnavailableFallback from './SlideUnavailableFallback'

interface Props {
  tab: PlaylistTab
  isActive: boolean
  onReady: () => void
  onFail: () => void
}

/**
 * Renders a public Power BI "Publish to Web" link (`https://app.powerbi.com/view?r=...`)
 * edge-to-edge on desktop displays while tucking Microsoft's bottom footer bar off-screen.
 */
export default function PublicPowerBIRenderer({ tab, onReady, onFail }: Props) {
  const onReadyRef = useRef(onReady)
  const onFailRef = useRef(onFail)
  const readyFiredRef = useRef(false)

  const embedUrl = (tab.powerbi?.embedUrl || tab.url || '').trim()
  const [loadFailed, setLoadFailed] = useState(!embedUrl)
  const [retryTick, setRetryTick] = useState(0)

  useEffect(() => {
    onReadyRef.current = onReady
    onFailRef.current = onFail
  }, [onReady, onFail])

  useEffect(() => {
    setLoadFailed(!embedUrl)
  }, [embedUrl])

  useEffect(() => {
    if (!loadFailed || !embedUrl) return
    const timer = setTimeout(() => {
      setLoadFailed(false)
      setRetryTick((t) => t + 1)
    }, 30_000)
    return () => clearTimeout(timer)
  }, [loadFailed, embedUrl])

  useEffect(() => {
    readyFiredRef.current = false
    const timer = setTimeout(() => {
      if (!readyFiredRef.current) {
        readyFiredRef.current = true
        onReadyRef.current()
      }
    }, 4500)
    return () => clearTimeout(timer)
  }, [embedUrl, retryTick])

  if (!embedUrl || loadFailed) {
    return (
      <SlideUnavailableFallback
        slideTitle={tab.title || 'Microsoft Power BI'}
        fixHint="Check your Power BI Publish to Web link in Variabl and verify your internet connection."
      />
    )
  }

  return (
    <div className="w-full h-full bg-[#0b0d10] relative overflow-hidden">
      <div
        className="absolute inset-x-0 top-0"
        style={{ height: 'calc(100% + 38px)' }}
      >
        <iframe
          key={`${embedUrl}-${retryTick}`}
          src={embedUrl}
          title={tab.title || 'Power BI Report'}
          onLoad={() => {
            setLoadFailed(false)
            if (!readyFiredRef.current) {
              readyFiredRef.current = true
              onReadyRef.current()
            }
          }}
          onError={() => {
            setLoadFailed(true)
            if (!readyFiredRef.current) {
              readyFiredRef.current = true
              onFailRef.current()
            }
          }}
          allow="fullscreen"
          allowFullScreen
          className="w-full h-full border-0 block"
        />
      </div>
    </div>
  )
}
