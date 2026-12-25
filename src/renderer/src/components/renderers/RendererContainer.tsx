import { PlaylistTab } from '@/stores/useAppStore'
import YouTubeRenderer from './YouTubeRenderer'
import ImageRenderer from './ImageRenderer'
import PdfRenderer from './PdfRenderer'
import VideoRenderer from './VideoRenderer'
import MessageRenderer from './MessageRenderer'
import GSheetRenderer from './GSheetRenderer'
import GoogleSheetPrivateRenderer from './GoogleSheetPrivateRenderer'
import WeatherRenderer from './WeatherRenderer'
import PowerBIRenderer from './PowerBIRenderer'
import BBCNewsRenderer from './BBCNewsRenderer'
import M365ExcelRenderer from './M365ExcelRenderer'
import M365CalendarRenderer from './M365CalendarRenderer'

interface RendererProps {
  playlistId: string
  tab: PlaylistTab | null
  isActive: boolean
  isPaused?: boolean
  syncOffsetMs?: number
  syncOffsetCapturedAt?: number
  onFinish?: () => void
  onReady: () => void
  onFail: () => void
}

export default function RendererContainer({
  playlistId,
  tab,
  isActive,
  isPaused,
  syncOffsetMs,
  syncOffsetCapturedAt,
  onFinish,
  onReady,
  onFail
}: RendererProps) {
  if (!tab) return null

  const lowerType = (tab.type || '').toLowerCase()
  const lowerUrl = (tab.url || '').toLowerCase()

  const isGoogleSheetPrivate = lowerType === 'google_sheet_private' || Boolean(tab.googleSheet)
  const isM365Excel = lowerType === 'm365_excel' || Boolean(tab.m365Excel)
  const isM365Calendar = lowerType === 'm365_calendar' || Boolean(tab.m365Calendar)
  const isPdf = lowerType === 'pdf' || Boolean(tab.pdf)
  const isWeather = lowerType === 'weather' || Boolean(tab.weather)
  const isBbcNews = lowerType === 'bbcnews' || lowerType === 'bbc_news' || Boolean(tab.bbcNews)
  const isPowerBI = lowerType === 'powerbi' || Boolean(tab.powerbi)
  const isYouTube =
    lowerType === 'youtube' ||
    tab.faviconURL?.toLowerCase().includes('youtube.com') ||
    lowerUrl.includes('youtube.com') ||
    lowerUrl.includes('youtu.be')
  const isImage = lowerType === 'image'
  const isVideo = lowerType === 'video' || (!isYouTube && /\.(mp4|webm)(\?|$|#)/i.test(lowerUrl))
  const isMessage = lowerType === 'message' || lowerType === 'announcement'
  const isGSheet = lowerType === 'gsheet' || lowerUrl.includes('docs.google.com/spreadsheets')

  if (isGoogleSheetPrivate) {
    return (
      <GoogleSheetPrivateRenderer
        playlistId={playlistId}
        tab={tab}
        isActive={isActive}
        isPaused={isPaused}
        onReady={onReady}
        onFail={onFail}
      />
    )
  }

  if (isM365Excel) {
    return (
      <M365ExcelRenderer
        playlistId={playlistId}
        tab={tab}
        isActive={isActive}
        isPaused={isPaused}
        onReady={onReady}
        onFail={onFail}
      />
    )
  }

  if (isM365Calendar) {
    return (
      <M365CalendarRenderer
        playlistId={playlistId}
        tab={tab}
        isActive={isActive}
        isPaused={isPaused}
        onReady={onReady}
        onFail={onFail}
      />
    )
  }

  if (isPdf) {
    return <PdfRenderer tab={tab} isActive={isActive} onReady={onReady} onFail={onFail} />
  }

  if (isWeather) {
    return <WeatherRenderer tab={tab} isActive={isActive} onReady={onReady} onFail={onFail} />
  }

  if (isBbcNews) {
    return <BBCNewsRenderer tab={tab} isActive={isActive} isPaused={isPaused} onReady={onReady} onFail={onFail} />
  }

  if (isPowerBI) {
    return <PowerBIRenderer playlistId={playlistId} tab={tab} isActive={isActive} onReady={onReady} onFail={onFail} />
  }

  if (isYouTube) {
    return (
      <YouTubeRenderer
        tab={tab}
        isActive={isActive}
        isPaused={isPaused}
        onFinish={onFinish}
        onReady={onReady}
        onFail={onFail}
      />
    )
  }

  if (isImage) {
    return <ImageRenderer tab={tab} isActive={isActive} onReady={onReady} onFail={onFail} />
  }

  if (isVideo) {
    return (
      <VideoRenderer
        tab={tab}
        isActive={isActive}
        isPaused={isPaused}
        syncOffsetMs={syncOffsetMs}
        syncOffsetCapturedAt={syncOffsetCapturedAt}
        onFinish={onFinish}
        onReady={onReady}
        onFail={onFail}
      />
    )
  }

  if (isMessage) {
    return <MessageRenderer tab={tab} isActive={isActive} onReady={onReady} onFail={onFail} />
  }

  if (isGSheet) {
    return <GSheetRenderer tab={tab} isActive={isActive} onReady={onReady} onFail={onFail} />
  }

  return null
}
