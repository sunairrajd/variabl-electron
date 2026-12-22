import { PlaylistTab } from '@/stores/useAppStore'
import { useEffect, useState } from 'react'
import { cn } from '@/lib/utils'
import SlideUnavailableFallback from './SlideUnavailableFallback'

interface Props {
  tab: PlaylistTab
  isActive: boolean
  onReady: () => void
  onFail: () => void
}

export default function ImageRenderer({ tab, onReady, onFail }: Props) {
  const imageUrl = (tab.url || '').trim()
  const [loadFailed, setLoadFailed] = useState(!imageUrl)
  const [retryTick, setRetryTick] = useState(0)

  useEffect(() => {
    setLoadFailed(!imageUrl)
  }, [imageUrl])

  useEffect(() => {
    if (!loadFailed || !imageUrl) return
    const timer = setTimeout(() => {
      setLoadFailed(false)
      setRetryTick((t) => t + 1)
    }, 30_000)
    return () => clearTimeout(timer)
  }, [loadFailed, imageUrl])

  const handleLoad = () => {
    setLoadFailed(false)
    onReady()
  }

  const handleError = () => {
    setLoadFailed(true)
    onFail()
  }

  const bgColor = tab.backgroundColor || 'black'
  const objectFitClass = tab.scale === 'fill' ? 'object-cover' : 'object-contain'

  return (
    <div 
      className="w-full h-full overflow-hidden flex items-center justify-center"
      style={{ backgroundColor: bgColor }}
    >
      {loadFailed ? (
        <SlideUnavailableFallback
          slideTitle={tab.title || 'Image'}
          fixHint="Check that this image is still available in Variabl and this device is connected to the internet."
        />
      ) : (
        <img
          key={`${imageUrl}-${retryTick}`}
          src={imageUrl}
          alt={tab.title}
          onLoad={handleLoad}
          onError={handleError}
          className={cn(
            "w-full h-full",
            objectFitClass
          )}
        />
      )}
    </div>
  )
}
