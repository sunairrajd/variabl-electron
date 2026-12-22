import { PlaylistTab } from '@/stores/useAppStore'
import { useEffect, useRef, useState } from 'react'
import SlideUnavailableFallback from './SlideUnavailableFallback'
import {
  Sun,
  Moon,
  CloudSun,
  CloudMoon,
  Cloud,
  CloudFog,
  CloudRain,
  CloudLightning,
  CloudSnow,
} from 'lucide-react'

import bgClearDay from '@/assets/weather/clear_day.jpg'
import bgClearNight from '@/assets/weather/clear_night.jpg'
import bgPartlyCloudyDay from '@/assets/weather/partly_cloudy_day.jpg'
import bgPartlyCloudyNight from '@/assets/weather/partly_cloudy_night.jpg'
import bgCloudy from '@/assets/weather/cloudy.jpg'
import bgMist from '@/assets/weather/mist.jpg'
import bgRain from '@/assets/weather/rain.jpg'
import bgStorm from '@/assets/weather/storm.jpg'
import bgSnow from '@/assets/weather/snow.jpg'

interface Props {
  tab: PlaylistTab
  isActive: boolean
  onReady: () => void
  onFail: () => void
}

type WeatherScene =
  | 'clear_day'
  | 'clear_night'
  | 'partly_cloudy_day'
  | 'partly_cloudy_night'
  | 'cloudy'
  | 'mist'
  | 'rain'
  | 'storm'
  | 'snow'

interface HourlyPoint {
  time: string
  tempC: number
  tempF: number
  conditionCode: number
  isDay: boolean
}

interface DailyPoint {
  dayLabel: string
  maxTempC: number
  maxTempF: number
  minTempC: number
  minTempF: number
  conditionCode: number
}

interface WeatherSnapshot {
  locationName: string
  region: string
  tempC: number
  tempF: number
  feelsLikeC: number
  feelsLikeF: number
  highC: number
  highF: number
  lowC: number
  lowF: number
  isDay: boolean
  conditionText: string
  conditionCode: number
  usEpaIndex: number | null
  pm25: number | null
  hourly: HourlyPoint[]
  daily: DailyPoint[]
}

const SCENE_BG: Record<WeatherScene, string> = {
  clear_day: bgClearDay,
  clear_night: bgClearNight,
  partly_cloudy_day: bgPartlyCloudyDay,
  partly_cloudy_night: bgPartlyCloudyNight,
  cloudy: bgCloudy,
  mist: bgMist,
  rain: bgRain,
  storm: bgStorm,
  snow: bgSnow,
}

function getAtmosphericOverlay(scene: WeatherScene, isDay: boolean): {
  scrim: string
  celestialGlow: string
} {
  if (!isDay && (scene === 'mist' || scene === 'snow' || scene === 'rain' || scene === 'cloudy')) {
    return {
      scrim:
        'linear-gradient(180deg, rgba(8, 15, 42, 0.56) 0%, rgba(12, 24, 58, 0.42) 50%, rgba(7, 13, 36, 0.62) 100%)',
      celestialGlow:
        'radial-gradient(circle at 78% 22%, rgba(186, 230, 253, 0.22) 0%, rgba(129, 140, 248, 0.08) 38%, transparent 68%)',
    }
  }
  switch (scene) {
    case 'clear_day':
      return {
        scrim:
          'linear-gradient(180deg, rgba(7, 52, 92, 0.14) 0%, rgba(12, 74, 110, 0.05) 48%, rgba(7, 45, 78, 0.24) 100%)',
        celestialGlow:
          'radial-gradient(circle at 76% 24%, rgba(254, 240, 138, 0.26) 0%, rgba(251, 191, 36, 0.08) 34%, transparent 64%)',
      }
    case 'partly_cloudy_day':
      return {
        scrim:
          'linear-gradient(180deg, rgba(12, 58, 108, 0.16) 0%, rgba(15, 68, 122, 0.08) 50%, rgba(10, 42, 78, 0.26) 100%)',
        celestialGlow:
          'radial-gradient(circle at 82% 20%, rgba(254, 243, 199, 0.24) 0%, rgba(253, 224, 71, 0.06) 36%, transparent 64%)',
      }
    case 'cloudy':
    case 'mist':
      return {
        scrim:
          'linear-gradient(180deg, rgba(15, 38, 72, 0.28) 0%, rgba(15, 42, 76, 0.20) 50%, rgba(12, 32, 60, 0.34) 100%)',
        celestialGlow:
          'radial-gradient(circle at 80% 18%, rgba(254, 243, 199, 0.18) 0%, transparent 56%)',
      }
    case 'snow':
      return {
        scrim:
          'linear-gradient(180deg, rgba(12, 42, 82, 0.18) 0%, rgba(12, 46, 92, 0.10) 50%, rgba(10, 32, 68, 0.28) 100%)',
        celestialGlow:
          'radial-gradient(circle at 80% 16%, rgba(224, 242, 254, 0.20) 0%, transparent 58%)',
      }
    case 'clear_night':
    case 'partly_cloudy_night':
      return {
        scrim:
          'linear-gradient(180deg, rgba(6, 10, 28, 0.10) 0%, rgba(6, 10, 28, 0.04) 50%, rgba(6, 12, 30, 0.22) 100%)',
        celestialGlow:
          'radial-gradient(circle at 75% 26%, rgba(186, 230, 253, 0.18) 0%, rgba(99, 102, 241, 0.06) 38%, transparent 66%)',
      }
    case 'storm':
      return {
        scrim:
          'linear-gradient(180deg, rgba(10, 8, 30, 0.14) 0%, rgba(10, 8, 30, 0.06) 50%, rgba(8, 8, 26, 0.24) 100%)',
        celestialGlow:
          'radial-gradient(circle at 72% 24%, rgba(196, 181, 253, 0.18) 0%, transparent 58%)',
      }
    case 'rain':
    default:
      return {
        scrim:
          'linear-gradient(180deg, rgba(8, 24, 44, 0.16) 0%, rgba(8, 24, 44, 0.08) 50%, rgba(6, 18, 36, 0.26) 100%)',
        celestialGlow:
          'radial-gradient(circle at 50% 45%, rgba(56, 189, 248, 0.10) 0%, transparent 64%)',
      }
  }
}

const CACHE_TTL_MS = 15 * 60 * 1000
const WEATHER_API_KEY = '08d85be468ac4d7285f204926261812'
const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

// Module-level 15-minute cache so tab rotations NEVER re-fetch WeatherAPI
const weatherCache = new Map<string, { expiresAt: number; data: WeatherSnapshot }>()

function cacheKey(location: string, lang: string): string {
  return `${location.trim().toLowerCase()}::${lang.trim().toLowerCase() || 'en'}`
}

function classifyScene(code: number, isDay: boolean): WeatherScene {
  if (code === 1087 || (code >= 1273 && code <= 1282)) return 'storm'
  if (
    code === 1066 ||
    code === 1069 ||
    code === 1072 ||
    code === 1114 ||
    code === 1117 ||
    (code >= 1204 && code <= 1237) ||
    (code >= 1249 && code <= 1264)
  ) {
    return 'snow'
  }
  if (code === 1063 || (code >= 1150 && code <= 1201) || (code >= 1240 && code <= 1246)) {
    return 'rain'
  }
  if (code === 1030 || code === 1036 || code === 1135 || code === 1147) return 'mist'
  if (code === 1000) return isDay ? 'clear_day' : 'clear_night'
  if (code === 1003) return isDay ? 'partly_cloudy_day' : 'partly_cloudy_night'
  if (!isDay && (code === 1006 || code === 1009)) return 'partly_cloudy_night'
  return 'cloudy'
}

function getAqiMeta(index: number | null) {
  if (!index || index < 1) return null
  switch (index) {
    case 1: return { index: 1, label: 'Good', dotColor: '#4ADE80' }
    case 2: return { index: 2, label: 'Moderate', dotColor: '#FACC15' }
    case 3: return { index: 3, label: 'Sensitive', dotColor: '#FB923C' }
    case 4: return { index: 4, label: 'Unhealthy', dotColor: '#F87171' }
    case 5: return { index: 5, label: 'Very Unhealthy', dotColor: '#C084FC' }
    default: return { index: 6, label: 'Hazardous', dotColor: '#FB7185' }
  }
}

const FONT_CSS: Record<string, string> = {
  geist: 'Geist, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  poppins: '"Poppins", Geist, -apple-system, sans-serif',
  inter: '"Inter", Geist, -apple-system, sans-serif',
  serif: 'Georgia, Cambria, "Times New Roman", serif',
  mono: '"Geist Mono", ui-monospace, SFMono-Regular, monospace',
}

async function fetchWeatherSnapshot(location: string, lang: string): Promise<WeatherSnapshot | null> {
  const key = cacheKey(location, lang)
  const existing = weatherCache.get(key)
  if (existing && existing.expiresAt > Date.now()) {
    return existing.data
  }

  try {
    const params = new URLSearchParams({
      key: WEATHER_API_KEY,
      q: location.trim() || 'London',
      days: '7',
      aqi: 'yes',
      alerts: 'no',
    })
    if (lang && lang !== 'en') {
      params.set('lang', lang)
    }

    const res = await fetch(`https://api.weatherapi.com/v1/forecast.json?${params.toString()}`)
    if (!res.ok) return existing?.data ?? null
    const raw = await res.json()

    const forecastDays: any[] = Array.isArray(raw?.forecast?.forecastday) ? raw.forecast.forecastday : []
    const today = forecastDays[0]?.day
    const localEpoch = Number(raw?.location?.localtime_epoch || Math.floor(Date.now() / 1000))
    const aq = raw?.current?.air_quality

    const allHours: any[] = []
    for (const day of forecastDays.slice(0, 2)) {
      if (Array.isArray(day?.hour)) allHours.push(...day.hour)
    }
    const upcoming = allHours.filter((h) => Number(h?.time_epoch || 0) >= localEpoch - 1800)
    const hourly: HourlyPoint[] = []
    for (let i = 0; i < upcoming.length && hourly.length < 6; i += 2) {
      const h = upcoming[i]
      const timeStr = typeof h?.time === 'string' && h.time.includes(' ') ? h.time.split(' ')[1] : '--:--'
      hourly.push({
        time: timeStr,
        tempC: Math.round(Number(h?.temp_c ?? 0)),
        tempF: Math.round(Number(h?.temp_f ?? 0)),
        conditionCode: Number(h?.condition?.code || 1000),
        isDay: Number(h?.is_day ?? 1) === 1,
      })
    }

    const daily: DailyPoint[] = forecastDays.slice(0, 7).map((fd, idx) => {
      const dateStr = String(fd?.date || '')
      const parsedDate = new Date(`${dateStr}T12:00:00Z`)
      const dayLabel = idx === 0 ? 'Today' : (SHORT_DAYS[parsedDate.getUTCDay()] || dateStr)
      return {
        dayLabel,
        maxTempC: Math.round(Number(fd?.day?.maxtemp_c ?? 0)),
        maxTempF: Math.round(Number(fd?.day?.maxtemp_f ?? 0)),
        minTempC: Math.round(Number(fd?.day?.mintemp_c ?? 0)),
        minTempF: Math.round(Number(fd?.day?.mintemp_f ?? 0)),
        conditionCode: Number(fd?.day?.condition?.code || 1000),
      }
    })

    const snapshot: WeatherSnapshot = {
      locationName: String(raw?.location?.name || location),
      region: String(raw?.location?.region || ''),
      tempC: Math.round(Number(raw?.current?.temp_c ?? 0)),
      tempF: Math.round(Number(raw?.current?.temp_f ?? 0)),
      feelsLikeC: Math.round(Number(raw?.current?.feelslike_c ?? raw?.current?.temp_c ?? 0)),
      feelsLikeF: Math.round(Number(raw?.current?.feelslike_f ?? raw?.current?.temp_f ?? 0)),
      highC: Math.round(Number(today?.maxtemp_c ?? raw?.current?.temp_c ?? 0)),
      highF: Math.round(Number(today?.maxtemp_f ?? raw?.current?.temp_f ?? 0)),
      lowC: Math.round(Number(today?.mintemp_c ?? raw?.current?.temp_c ?? 0)),
      lowF: Math.round(Number(today?.mintemp_f ?? raw?.current?.temp_f ?? 0)),
      isDay: Number(raw?.current?.is_day ?? 1) === 1,
      conditionText: String(raw?.current?.condition?.text || 'Clear'),
      conditionCode: Number(raw?.current?.condition?.code || 1000),
      usEpaIndex: typeof aq?.['us-epa-index'] === 'number' ? aq['us-epa-index'] : null,
      pm25: typeof aq?.pm2_5 === 'number' ? Math.round(aq.pm2_5 * 10) / 10 : null,
      hourly,
      daily,
    }

    weatherCache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, data: snapshot })
    return snapshot
  } catch {
    return existing?.data ?? null
  }
}

function WeatherGlyph({
  scene,
  color,
  size,
  strokeWidth = 1.6,
}: {
  scene: WeatherScene
  color: string
  size: string
  strokeWidth?: number
}) {
  const iconStyle = {
    width: size,
    height: size,
    color,
    filter: 'drop-shadow(0 4px 16px rgba(0, 0, 0, 0.24))',
  }

  switch (scene) {
    case 'clear_day':
      return <Sun style={iconStyle} strokeWidth={strokeWidth} />
    case 'clear_night':
      return <Moon style={iconStyle} strokeWidth={strokeWidth} />
    case 'partly_cloudy_day':
      return <CloudSun style={iconStyle} strokeWidth={strokeWidth} />
    case 'partly_cloudy_night':
      return <CloudMoon style={iconStyle} strokeWidth={strokeWidth} />
    case 'rain':
      return <CloudRain style={iconStyle} strokeWidth={strokeWidth} />
    case 'storm':
      return <CloudLightning style={iconStyle} strokeWidth={strokeWidth} />
    case 'snow':
      return <CloudSnow style={iconStyle} strokeWidth={strokeWidth} />
    case 'mist':
      return <CloudFog style={iconStyle} strokeWidth={strokeWidth} />
    default:
      return <Cloud style={iconStyle} strokeWidth={strokeWidth} />
  }
}

export default function WeatherRenderer({ tab, onReady }: Props) {
  const onReadyRef = useRef(onReady)
  const cfg = tab.weather || {
    location: 'London',
    unit: 'c' as const,
    layout: 'temperature' as const,
    forecast: 'none' as const,
    language: 'en',
    font: 'geist' as const,
    textColor: '#FFFFFF',
    showAqi: true,
  }

  const [data, setData] = useState<WeatherSnapshot | null>(
    () => weatherCache.get(cacheKey(cfg.location, cfg.language))?.data ?? null
  )
  const [hasAttemptedFetch, setHasAttemptedFetch] = useState<boolean>(
    () => Boolean(weatherCache.get(cacheKey(cfg.location, cfg.language))?.data)
  )

  useEffect(() => {
    onReadyRef.current = onReady
  }, [onReady])

  useEffect(() => {
    onReadyRef.current()
  }, [])

  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout> | null = null

    const scheduleLoad = async () => {
      const fresh = await fetchWeatherSnapshot(cfg.location, cfg.language)
      if (!active) return
      if (fresh) {
        setData(fresh)
      }
      setHasAttemptedFetch(true)
      timer = setTimeout(scheduleLoad, fresh ? CACHE_TTL_MS : 45_000)
    }

    scheduleLoad()
    return () => {
      active = false
      if (timer) clearTimeout(timer)
    }
  }, [cfg.location, cfg.language])

  const scene: WeatherScene = data
    ? classifyScene(data.conditionCode, data.isDay)
    : 'partly_cloudy_night'
  const atmosphere = getAtmosphericOverlay(scene, data?.isDay ?? true)
  const textColor = cfg.textColor || '#FFFFFF'
  const isCelsius = cfg.unit !== 'f'
  const aqiMeta = cfg.showAqi && data ? getAqiMeta(data.usEpaIndex) : null
  const showForecast = cfg.forecast === 'hourly' || cfg.forecast === 'daily'

  return (
    <div
      className="w-full h-full relative overflow-hidden flex flex-col justify-between select-none bg-[#0F172A]"
      style={{
        color: textColor,
        fontFamily: FONT_CSS[cfg.font] || FONT_CSS.geist,
        containerType: 'size',
      }}
    >
      {/* Photorealistic Weather Background Photo */}
      <img
        src={SCENE_BG[scene]}
        alt=""
        className="absolute inset-0 w-full h-full object-cover pointer-events-none select-none"
      />

      {/* Scene-Aware Day/Night Atmospheric Tint & Celestial Glow */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{ background: atmosphere.scrim }}
      />
      <div
        className="absolute inset-0 pointer-events-none"
        style={{ background: atmosphere.celestialGlow }}
      />

      {!data && hasAttemptedFetch ? (
        <div className="relative z-10 flex-1 w-full h-full">
          <SlideUnavailableFallback
            slideTitle={tab.title || cfg.location || 'Weather'}
            fixHint="Check the location name in your playlist settings and verify your internet connection."
          />
        </div>
      ) : !data ? (
        <div className="relative z-10 flex-1 flex items-center justify-center">
          <span style={{ fontSize: 'clamp(18px, 4cqmin, 32px)', opacity: 0.85 }}>
            Loading weather for {cfg.location}...
          </span>
        </div>
      ) : (
        <div
          className="relative z-10 w-full h-full flex flex-col justify-between"
          style={{ padding: 'clamp(22px, 4.8cqmin, 56px)' }}
        >
          {/* Top Row */}
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div
                className="font-semibold tracking-tight truncate"
                style={{
                  fontSize: 'clamp(26px, 6.8cqmin, 56px)',
                  lineHeight: 1.12,
                  textShadow: '0 2px 14px rgba(0,0,0,0.24)',
                }}
              >
                {data.locationName}
              </div>
              {data.region && data.region !== data.locationName && (
                <div className="truncate" style={{ fontSize: 'clamp(15px, 3.1cqmin, 25px)', opacity: 0.82, marginTop: '0.15em' }}>
                  {data.region}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-end" style={{ gap: 'clamp(6px, 1.3cqmin, 14px)' }}>
              {[
                `High: ${isCelsius ? data.highC : data.highF}°`,
                `Low: ${isCelsius ? data.lowC : data.lowF}°`,
                `Feels Like ${isCelsius ? data.feelsLikeC : data.feelsLikeF}°`,
              ].map((pill) => (
                <span
                  key={pill}
                  className="rounded-full font-medium whitespace-nowrap backdrop-blur-md"
                  style={{
                    fontSize: 'clamp(14px, 3.1cqmin, 24px)',
                    padding: '0.45em 1.05em',
                    border: '1px solid rgba(255, 255, 255, 0.30)',
                    backgroundColor: 'rgba(15, 23, 42, 0.22)',
                  }}
                >
                  {pill}
                </span>
              ))}
              {aqiMeta && (
                <span
                  className="rounded-full font-medium whitespace-nowrap backdrop-blur-md inline-flex items-center"
                  style={{
                    fontSize: 'clamp(14px, 3.1cqmin, 24px)',
                    padding: '0.45em 1.05em',
                    gap: '0.45em',
                    border: '1px solid rgba(255, 255, 255, 0.34)',
                    backgroundColor: 'rgba(15, 23, 42, 0.28)',
                  }}
                >
                  <span
                    className="rounded-full inline-block"
                    style={{ width: '0.58em', height: '0.58em', backgroundColor: aqiMeta.dotColor }}
                  />
                  AQI {aqiMeta.index} · {aqiMeta.label}
                  {data.pm25 !== null && (
                    <span style={{ opacity: 0.80 }}>· PM2.5 {Math.round(data.pm25)}</span>
                  )}
                </span>
              )}
            </div>
          </div>

          {/* Center Hero */}
          <div className="flex-1 flex flex-col items-center justify-center text-center">
            {cfg.layout === 'sentence' ? (
              <div className="flex flex-col items-center max-w-[88%]" style={{ gap: 'clamp(12px, 2.6cqmin, 28px)' }}>
                <WeatherGlyph scene={scene} color={textColor} size="clamp(64px, 18cqmin, 140px)" strokeWidth={1.5} />
                <p
                  className="font-medium leading-snug"
                  style={{
                    fontSize: 'clamp(28px, 7.2cqmin, 64px)',
                    textShadow: '0 2px 16px rgba(0,0,0,0.28)',
                  }}
                >
                  It&apos;s currently <span className="font-bold">{isCelsius ? data.tempC : data.tempF}°{isCelsius ? 'C' : 'F'}</span> and{' '}
                  <span className="lowercase">{data.conditionText}</span> in {data.locationName}.
                </p>
                {aqiMeta && (
                  <p style={{ fontSize: 'clamp(18px, 3.7cqmin, 30px)', opacity: 0.88 }}>
                    Air quality is {aqiMeta.label.toLowerCase()} (US EPA {aqiMeta.index}/6)
                    {data.pm25 !== null ? ` · PM2.5 ${data.pm25} µg/m³` : ''}.
                  </p>
                )}
              </div>
            ) : (
              <div className="flex flex-col items-center" style={{ gap: 'clamp(8px, 1.6cqmin, 18px)' }}>
                <div className="flex items-center justify-center" style={{ gap: 'clamp(20px, 4.2cqmin, 44px)' }}>
                  <WeatherGlyph
                    scene={scene}
                    color={textColor}
                    size={showForecast ? 'clamp(78px, 21cqmin, 168px)' : 'clamp(100px, 27cqmin, 216px)'}
                    strokeWidth={1.55}
                  />
                  <span
                    className="font-normal tracking-tighter leading-none tabular-nums"
                    style={{
                      fontSize: showForecast ? 'clamp(88px, 25cqmin, 196px)' : 'clamp(112px, 31cqmin, 248px)',
                      textShadow: '0 4px 24px rgba(0,0,0,0.26)',
                    }}
                  >
                    {isCelsius ? data.tempC : data.tempF}°
                  </span>
                </div>
                <div
                  style={{
                    fontSize: showForecast ? 'clamp(22px, 5.2cqmin, 42px)' : 'clamp(26px, 6.2cqmin, 50px)',
                    opacity: 0.96,
                    textShadow: '0 2px 14px rgba(0,0,0,0.24)',
                  }}
                >
                  {data.conditionText}
                </div>
              </div>
            )}
          </div>

          {/* Bottom Optional Forecast Cards (Individual Frosted Glass Tiles) */}
          {cfg.forecast === 'hourly' && data.hourly.length > 0 && (
            <div
              className="grid flex-shrink-0"
              style={{
                gridTemplateColumns: `repeat(${Math.min(6, data.hourly.length)}, minmax(0, 1fr))`,
                gap: 'clamp(8px, 1.5cqmin, 16px)',
              }}
            >
              {data.hourly.slice(0, 6).map((slot, idx) => (
                <div
                  key={idx}
                  className="rounded-2xl backdrop-blur-md flex flex-col items-center justify-center text-center"
                  style={{
                    gap: 'clamp(4px, 0.9cqmin, 10px)',
                    padding: 'clamp(12px, 2.2cqmin, 22px) clamp(8px, 1.4cqmin, 16px)',
                    backgroundColor: 'rgba(15, 23, 42, 0.26)',
                    border: '1px solid rgba(255, 255, 255, 0.28)',
                  }}
                >
                  <span className="font-medium whitespace-nowrap" style={{ fontSize: 'clamp(14px, 2.9cqmin, 22px)', opacity: 0.88 }}>
                    {slot.time}
                  </span>
                  <WeatherGlyph
                    scene={classifyScene(slot.conditionCode, slot.isDay)}
                    color={textColor}
                    size="clamp(26px, 5.6cqmin, 46px)"
                    strokeWidth={1.75}
                  />
                  <span className="font-semibold tabular-nums whitespace-nowrap" style={{ fontSize: 'clamp(18px, 3.8cqmin, 28px)' }}>
                    {isCelsius ? slot.tempC : slot.tempF}°
                  </span>
                </div>
              ))}
            </div>
          )}

          {cfg.forecast === 'daily' && data.daily.length > 0 && (
            <div
              className="grid flex-shrink-0"
              style={{
                gridTemplateColumns: `repeat(${Math.min(7, data.daily.length)}, minmax(0, 1fr))`,
                gap: 'clamp(8px, 1.4cqmin, 16px)',
              }}
            >
              {data.daily.slice(0, 7).map((day, idx) => (
                <div
                  key={idx}
                  className="rounded-2xl backdrop-blur-md flex flex-col items-center justify-center text-center"
                  style={{
                    gap: 'clamp(4px, 0.9cqmin, 10px)',
                    padding: 'clamp(12px, 2.2cqmin, 22px) clamp(6px, 1.2cqmin, 14px)',
                    backgroundColor: 'rgba(15, 23, 42, 0.26)',
                    border: '1px solid rgba(255, 255, 255, 0.28)',
                  }}
                >
                  <span className="font-medium whitespace-nowrap" style={{ fontSize: 'clamp(14px, 3.0cqmin, 22px)', opacity: 0.90 }}>
                    {day.dayLabel}
                  </span>
                  <WeatherGlyph
                    scene={classifyScene(day.conditionCode, true)}
                    color={textColor}
                    size="clamp(26px, 5.6cqmin, 46px)"
                    strokeWidth={1.75}
                  />
                  <div className="flex items-baseline justify-center gap-1.5 tabular-nums whitespace-nowrap">
                    <span className="font-semibold" style={{ fontSize: 'clamp(18px, 3.8cqmin, 28px)' }}>
                      {isCelsius ? day.maxTempC : day.maxTempF}°
                    </span>
                    <span style={{ fontSize: 'clamp(14px, 2.9cqmin, 22px)', opacity: 0.72 }}>
                      {isCelsius ? day.minTempC : day.minTempF}°
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
