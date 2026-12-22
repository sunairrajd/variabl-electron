import { PlaylistTab } from '@/stores/useAppStore'
import YouTubeRenderer from './YouTubeRenderer'
import ImageRenderer from './ImageRenderer'
import PdfRenderer from './PdfRenderer'
import VideoRenderer from './VideoRenderer'
import MessageRenderer from './MessageRenderer'
import GSheetRenderer from './GSheetRenderer'
import WeatherRenderer from './WeatherRenderer'
import PublicPowerBIRenderer from './PublicPowerBIRenderer'

interface RendererProps {
  tab: PlaylistTab | null
  isActive: boolean
  isPaused?: boolean
  onFinish?: () => void
  onReady: () => void
  onFail: () => void
}

export default function RendererContainer({ tab, isActive, isPaused, onFinish, onReady, onFail }: RendererProps) {
  if (!tab) return null

  const isYouTube = tab.type === 'youtube' || tab.faviconURL?.includes('youtube.com') || tab.url?.includes('youtube.com') || tab.url?.includes('youtu.be')
  const isImage = tab.type === 'image'
  const isPdf = tab.type === 'pdf' || Boolean(tab.pdf)
  const isVideo = tab.type === 'video' || (!isYouTube && /\.mp4(\?|$|#)/i.test(tab.url || ''))
  const isMessage = tab.type === 'message' || tab.type === 'announcement'
  const isGSheet = tab.type === 'gsheet'
  const isWeather = tab.type === 'weather' || Boolean(tab.weather)
  const isPublicPowerBI =
    tab.powerbi?.authType === 'public' ||
    ((tab.type === 'powerbi' || Boolean(tab.powerbi)) &&
      !tab.powerbi?.contentId &&
      (tab.powerbi?.embedUrl || tab.url || '').toLowerCase().includes('powerbi.') &&
      (tab.powerbi?.embedUrl || tab.url || '').toLowerCase().includes('/view'))

  if (isYouTube) {
    return <YouTubeRenderer tab={tab} isActive={isActive} isPaused={isPaused} onFinish={onFinish} onReady={onReady} onFail={onFail} />
  }

  if (isImage) {
    return <ImageRenderer tab={tab} isActive={isActive} onReady={onReady} onFail={onFail} />
  }

  if (isPdf) {
    return <PdfRenderer tab={tab} isActive={isActive} onReady={onReady} onFail={onFail} />
  }

  if (isVideo) {
    return <VideoRenderer tab={tab} isActive={isActive} isPaused={isPaused} onFinish={onFinish} onReady={onReady} onFail={onFail} />
  }

  if (isMessage) {
    return <MessageRenderer tab={tab} isActive={isActive} onReady={onReady} onFail={onFail} />
  }

  if (isGSheet) {
    return <GSheetRenderer tab={tab} isActive={isActive} onReady={onReady} onFail={onFail} />
  }

  if (isWeather) {
    return <WeatherRenderer tab={tab} isActive={isActive} onReady={onReady} onFail={onFail} />
  }

  if (isPublicPowerBI) {
    return <PublicPowerBIRenderer tab={tab} isActive={isActive} onReady={onReady} onFail={onFail} />
  }

  return null
}
