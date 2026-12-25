import { app, ipcMain, screen } from 'electron'
import type { MediaCacheConfig, MediaCacheStats, MonitorInfo } from '../shared/ipc'
import { stopPlayer, startSecondaryPlayers, stopSecondaryPlayers, markMonitorReady } from './player'

import os from 'os'
import path from 'path'
import { createWriteStream } from 'fs'
import fs from 'fs/promises'
import crypto from 'crypto'
import { Readable, Transform } from 'stream'
import { pipeline } from 'stream/promises'

const MB = 1024 * 1024
const GB = 1024 * MB
const FALLBACK_CACHE_MAX_BYTES = 512 * MB // fallback when statfs is unavailable
const AUTO_CACHE_MIN_BYTES = 300 * MB // absolute floor even on tight disks
const AUTO_CACHE_MAX_BYTES = 4 * GB // automatic ceiling unless user overrides
const DEFAULT_SINGLE_MAX_BYTES = 1 * GB // up from 60 MB for long high-bitrate signage videos
const PDF_SINGLE_HARD_MAX_BYTES = 250 * MB // PDFs are transferred over IPC as Uint8Array
const DISK_FREE_RESERVE_BYTES = 2 * GB // always keep at least 2 GiB free on the OS volume
const FREE_DISK_CACHE_FRACTION = 0.25 // use up to 25% of free space above the reserve

const inFlightPdfDownloads = new Map<string, Promise<Buffer>>()
const inFlightVideoDownloads = new Map<string, Promise<string>>()
const BACKEND_BASE_URL = 'https://tabrevolver.variabl.co'

let cachedMediaConfig: MediaCacheConfig | null = null

const BBC_ALLOWED_FEEDS: Record<string, string> = {
  world: 'https://feeds.bbci.co.uk/news/world/rss.xml',
  top: 'https://feeds.bbci.co.uk/news/rss.xml',
  uk: 'https://feeds.bbci.co.uk/news/uk/rss.xml',
  business: 'https://feeds.bbci.co.uk/news/business/rss.xml',
  technology: 'https://feeds.bbci.co.uk/news/technology/rss.xml',
  science: 'https://feeds.bbci.co.uk/news/science_and_environment/rss.xml',
  health: 'https://feeds.bbci.co.uk/news/health/rss.xml',
  entertainment: 'https://feeds.bbci.co.uk/news/entertainment_and_arts/rss.xml',
  politics: 'https://feeds.bbci.co.uk/news/politics/rss.xml',
  sport: 'https://feeds.bbci.co.uk/sport/rss.xml'
}

interface CachedBbcFeed {
  fetchedAtMs: number
  articles: Array<{
    title: string
    description: string
    link: string
    publishedAtMs: number | null
    imageUrl: string | null
  }>
}

const bbcRssCache = new Map<string, CachedBbcFeed>()
const BBC_CACHE_TTL_MS = 5 * 60 * 1000

function decodeXmlEntities(input: string): string {
  let text = input.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  text = text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16)
      return Number.isFinite(code) ? String.fromCodePoint(code) : _
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : _
    })
  return text.replace(/<[^>]+>/g, '').trim()
}

function parseBbcRssXml(xml: string, maxItems = 15): CachedBbcFeed['articles'] {
  const articles: CachedBbcFeed['articles'] = []
  const itemRegex = /<item\b[^>]*>([\s\S]*?)<\/item>/gi
  let match: RegExpExecArray | null
  while ((match = itemRegex.exec(xml)) !== null && articles.length < maxItems) {
    const block = match[1]
    const extract = (tag: string) => {
      const m = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i').exec(block)
      return m ? decodeXmlEntities(m[1]) : ''
    }
    const title = extract('title')
    if (!title) continue
    const description = extract('description')
    const link = extract('link') || 'https://www.bbc.com/news'
    const pubDateRaw = extract('pubDate')
    const parsedTime = pubDateRaw ? Date.parse(pubDateRaw) : NaN
    const publishedAtMs = Number.isFinite(parsedTime) ? parsedTime : null

    const thumbMatch =
      /<media:thumbnail[^>]+url=["']([^"']+)["']/i.exec(block) ||
      /<media:content[^>]+url=["']([^"']+)["']/i.exec(block) ||
      /<enclosure[^>]+url=["']([^"']+)["']/i.exec(block)
    const imageUrl = thumbMatch ? thumbMatch[1].replace(/\/standard\/\d+\//, '/standard/976/') : null

    articles.push({ title, description, link, publishedAtMs, imageUrl })
  }
  return articles
}

async function fetchBbcRssFeed(feedId?: string, explicitUrl?: string): Promise<CachedBbcFeed['articles']> {
  const fromId = feedId ? BBC_ALLOWED_FEEDS[feedId.toLowerCase()] : undefined
  const url =
    fromId ||
    (explicitUrl && explicitUrl.startsWith('https://feeds.bbci.co.uk/') ? explicitUrl : BBC_ALLOWED_FEEDS.world)

  const cached = bbcRssCache.get(url)
  if (cached && Date.now() - cached.fetchedAtMs < BBC_CACHE_TTL_MS && cached.articles.length > 0) {
    return cached.articles
  }

  try {
    const resp = await fetch(url, {
      headers: {
        'User-Agent': 'VariablPlayerDesktop/1.5',
        Accept: 'application/rss+xml, application/xml, text/xml'
      }
    })
    if (!resp.ok) {
      return cached?.articles || []
    }
    const xml = await resp.text()
    const parsed = parseBbcRssXml(xml)
    if (parsed.length > 0) {
      bbcRssCache.set(url, { fetchedAtMs: Date.now(), articles: parsed })
      return parsed
    }
    return cached?.articles || []
  } catch (err) {
    console.warn('[BbcRss] Failed fetching feed:', err)
    return cached?.articles || []
  }
}

async function parseJsonOrText(response: Response): Promise<any> {
  const text = await response.text()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return { error: text }
  }
}

async function getMediaCacheDir(): Promise<string> {
  const dir = path.join(app.getPath('userData'), 'media-cache')
  await fs.mkdir(dir, { recursive: true })
  return dir
}

function getMediaCacheConfigPath(): string {
  return path.join(app.getPath('userData'), 'media-cache-config.json')
}

function parsePositiveMbEnv(name: string): number | null {
  const raw = process.env[name]
  if (!raw) return null
  const mb = Number(raw)
  if (!Number.isFinite(mb) || mb <= 0) return null
  return Math.round(mb * MB)
}

async function loadMediaCacheConfig(): Promise<MediaCacheConfig> {
  if (cachedMediaConfig) return cachedMediaConfig
  const fallback: MediaCacheConfig = {
    maxTotalBytes: parsePositiveMbEnv('VARIABL_MEDIA_CACHE_MAX_MB'),
    maxSingleFileBytes: parsePositiveMbEnv('VARIABL_MEDIA_SINGLE_MAX_MB')
  }
  try {
    const raw = await fs.readFile(getMediaCacheConfigPath(), 'utf-8')
    const parsed = JSON.parse(raw)
    const maxTotalBytes =
      typeof parsed?.maxTotalBytes === 'number' && parsed.maxTotalBytes > 0
        ? Math.round(parsed.maxTotalBytes)
        : fallback.maxTotalBytes
    const maxSingleFileBytes =
      typeof parsed?.maxSingleFileBytes === 'number' && parsed.maxSingleFileBytes > 0
        ? Math.round(parsed.maxSingleFileBytes)
        : fallback.maxSingleFileBytes
    cachedMediaConfig = { maxTotalBytes, maxSingleFileBytes }
  } catch {
    cachedMediaConfig = fallback
  }
  return cachedMediaConfig
}

async function saveMediaCacheConfig(patch: Partial<MediaCacheConfig>): Promise<MediaCacheConfig> {
  const current = await loadMediaCacheConfig()
  const next: MediaCacheConfig = {
    maxTotalBytes:
      patch.maxTotalBytes === null
        ? null
        : typeof patch.maxTotalBytes === 'number' && Number.isFinite(patch.maxTotalBytes) && patch.maxTotalBytes > 0
          ? Math.max(AUTO_CACHE_MIN_BYTES, Math.round(patch.maxTotalBytes))
          : current.maxTotalBytes,
    maxSingleFileBytes:
      patch.maxSingleFileBytes === null
        ? null
        : typeof patch.maxSingleFileBytes === 'number' &&
            Number.isFinite(patch.maxSingleFileBytes) &&
            patch.maxSingleFileBytes > 0
          ? Math.max(64 * MB, Math.round(patch.maxSingleFileBytes))
          : current.maxSingleFileBytes
  }
  cachedMediaConfig = next
  await fs.writeFile(getMediaCacheConfigPath(), JSON.stringify(next, null, 2), 'utf-8')
  return next
}

async function getFreeDiskBytes(dir: string): Promise<number | null> {
  try {
    const info = await fs.statfs(dir)
    const free = Number(info.bavail) * Number(info.bsize)
    return Number.isFinite(free) && free >= 0 ? free : null
  } catch {
    return null
  }
}

async function scanCacheEntries(
  dir: string
): Promise<{ entries: Array<{ fullPath: string; size: number; mtimeMs: number }>; usedBytes: number }> {
  const names = await fs.readdir(dir)
  const entries: Array<{ fullPath: string; size: number; mtimeMs: number }> = []
  let usedBytes = 0
  for (const name of names) {
    if (name.endsWith('.tmp')) continue
    const fullPath = path.join(dir, name)
    const st = await fs.stat(fullPath).catch(() => null)
    if (!st || !st.isFile()) continue
    usedBytes += st.size
    entries.push({ fullPath, size: st.size, mtimeMs: st.mtimeMs })
  }
  return { entries, usedBytes }
}

async function resolveEffectiveCacheLimits(
  dir: string,
  currentUsedBytes?: number
): Promise<{
  effectiveMaxTotalBytes: number
  effectiveMaxSingleFileBytes: number
  freeDiskBytes: number | null
  config: MediaCacheConfig
}> {
  const config = await loadMediaCacheConfig()
  const freeDiskBytes = await getFreeDiskBytes(dir)
  const usedBytes = currentUsedBytes ?? (await scanCacheEntries(dir)).usedBytes

  let effectiveMaxTotalBytes: number
  if (config.maxTotalBytes !== null) {
    effectiveMaxTotalBytes = config.maxTotalBytes
    if (freeDiskBytes !== null) {
      const hardDiskCeiling = Math.max(AUTO_CACHE_MIN_BYTES, freeDiskBytes + usedBytes - DISK_FREE_RESERVE_BYTES)
      effectiveMaxTotalBytes = Math.min(effectiveMaxTotalBytes, hardDiskCeiling)
    }
  } else if (freeDiskBytes !== null) {
    // Include existing cache size so our own cached files don't shrink their own budget
    const budgetBase = Math.max(0, freeDiskBytes + usedBytes - DISK_FREE_RESERVE_BYTES)
    const dynamicTarget = Math.floor(budgetBase * FREE_DISK_CACHE_FRACTION)
    effectiveMaxTotalBytes = Math.min(AUTO_CACHE_MAX_BYTES, Math.max(AUTO_CACHE_MIN_BYTES, dynamicTarget))
  } else {
    effectiveMaxTotalBytes = FALLBACK_CACHE_MAX_BYTES
  }

  const desiredSingleMax = config.maxSingleFileBytes ?? DEFAULT_SINGLE_MAX_BYTES
  const effectiveMaxSingleFileBytes = Math.min(
    desiredSingleMax,
    Math.max(64 * MB, Math.floor(effectiveMaxTotalBytes * 0.75))
  )

  return {
    effectiveMaxTotalBytes,
    effectiveMaxSingleFileBytes,
    freeDiskBytes,
    config
  }
}

async function getMediaCacheStats(): Promise<MediaCacheStats> {
  const cacheDir = await getMediaCacheDir()
  const { entries, usedBytes } = await scanCacheEntries(cacheDir)
  const limits = await resolveEffectiveCacheLimits(cacheDir, usedBytes)
  return {
    cacheDir,
    usedBytes,
    fileCount: entries.length,
    effectiveMaxTotalBytes: limits.effectiveMaxTotalBytes,
    effectiveMaxSingleFileBytes: limits.effectiveMaxSingleFileBytes,
    freeDiskBytes: limits.freeDiskBytes,
    config: limits.config
  }
}

async function evictMediaCacheLru(dir: string, protectedPath?: string): Promise<void> {
  try {
    const { entries, usedBytes } = await scanCacheEntries(dir)
    const { effectiveMaxTotalBytes } = await resolveEffectiveCacheLimits(dir, usedBytes)
    let totalBytes = usedBytes
    if (totalBytes <= effectiveMaxTotalBytes) return
    entries.sort((a, b) => a.mtimeMs - b.mtimeMs)
    for (const entry of entries) {
      if (totalBytes <= effectiveMaxTotalBytes) break
      if (protectedPath && entry.fullPath === protectedPath) continue
      await fs.unlink(entry.fullPath).catch(() => {})
      totalBytes -= entry.size
    }
  } catch {
    // Non-fatal LRU eviction failure
  }
}

function resolveVideoExtension(parsedUrl: URL): 'mp4' | 'webm' | 'mov' {
  const lowerPath = parsedUrl.pathname.toLowerCase()
  if (lowerPath.endsWith('.webm')) return 'webm'
  if (lowerPath.endsWith('.mov')) return 'mov'
  return 'mp4'
}

async function fetchAndCachePdf(rawUrl: string): Promise<{ data: Uint8Array; cached: boolean }> {
  const trimmed = (rawUrl || '').trim()
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error('Invalid PDF URL')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Unsupported PDF URL protocol')
  }

  const cacheDir = await getMediaCacheDir()
  const hash = crypto.createHash('sha256').update(trimmed).digest('hex')
  const cachePath = path.join(cacheDir, `${hash}.pdf`)

  // 1. Serve immediately from local disk cache if already present
  try {
    const stat = await fs.stat(cachePath)
    if (stat.isFile() && stat.size > 0) {
      const existing = await fs.readFile(cachePath)
      const now = new Date()
      fs.utimes(cachePath, now, now).catch(() => {})
      return { data: new Uint8Array(existing), cached: true }
    }
  } catch {
    // Cache miss -> download once
  }

  // 2. Single-flight coalescing so multiple windows/tabs never download the same PDF concurrently
  let downloadPromise = inFlightPdfDownloads.get(trimmed)
  if (!downloadPromise) {
    downloadPromise = (async () => {
      const { effectiveMaxSingleFileBytes } = await resolveEffectiveCacheLimits(cacheDir)
      const pdfMaxBytes = Math.min(effectiveMaxSingleFileBytes, PDF_SINGLE_HARD_MAX_BYTES)
      const response = await fetch(trimmed)
      if (!response.ok) {
        throw new Error(`Failed to fetch PDF (${response.status})`)
      }
      const lenHeader = response.headers.get('content-length')
      if (lenHeader && Number(lenHeader) > pdfMaxBytes) {
        throw new Error(`PDF exceeds maximum cache size (${Math.round(pdfMaxBytes / MB)} MB)`)
      }
      const arrayBuf = await response.arrayBuffer()
      if (arrayBuf.byteLength === 0 || arrayBuf.byteLength > pdfMaxBytes) {
        throw new Error(`PDF file is empty or exceeds maximum cache size (${Math.round(pdfMaxBytes / MB)} MB)`)
      }
      const buf = Buffer.from(arrayBuf)
      const tmpPath = `${cachePath}.${Date.now()}.tmp`
      try {
        await fs.writeFile(tmpPath, buf)
        await fs.rename(tmpPath, cachePath)
        await evictMediaCacheLru(cacheDir, cachePath)
      } catch (err) {
        await fs.unlink(tmpPath).catch(() => {})
        console.warn('[PdfCache] Failed writing disk cache:', err)
      }
      return buf
    })().finally(() => {
      inFlightPdfDownloads.delete(trimmed)
    })
    inFlightPdfDownloads.set(trimmed, downloadPromise)
  }

  const buf = await downloadPromise
  return { data: new Uint8Array(buf), cached: false }
}

async function cacheMediaVideo(rawUrl: string): Promise<{ url: string; cached: boolean }> {
  const trimmed = (rawUrl || '').trim()
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error('Invalid video URL')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Unsupported video URL protocol')
  }

  const cacheDir = await getMediaCacheDir()
  const hash = crypto.createHash('sha256').update(trimmed).digest('hex')
  const ext = resolveVideoExtension(parsed)
  const fileName = `${hash}.${ext}`
  const cachePath = path.join(cacheDir, fileName)
  const localMediaUrl = `variabl-media://local/${fileName}`

  // 1. Instant hit from local disk cache
  try {
    const stat = await fs.stat(cachePath)
    if (stat.isFile() && stat.size > 0) {
      const now = new Date()
      fs.utimes(cachePath, now, now).catch(() => {})
      return { url: localMediaUrl, cached: true }
    }
  } catch {
    // Cache miss -> download once
  }

  // 2. Single-flight deduplication across windows / tabs — streamed directly to disk (zero RAM spike)
  let downloadPromise = inFlightVideoDownloads.get(trimmed)
  if (!downloadPromise) {
    downloadPromise = (async () => {
      const { effectiveMaxSingleFileBytes } = await resolveEffectiveCacheLimits(cacheDir)
      const controller = new AbortController()
      const response = await fetch(trimmed, { signal: controller.signal })
      if (!response.ok) {
        throw new Error(`Failed to fetch video (${response.status})`)
      }
      const lenHeader = response.headers.get('content-length')
      if (lenHeader && Number(lenHeader) > effectiveMaxSingleFileBytes) {
        controller.abort()
        throw new Error(
          `Video exceeds maximum local cache size (${Math.round(effectiveMaxSingleFileBytes / MB)} MB)`
        )
      }
      if (!response.body) {
        throw new Error('Video response has no readable body')
      }

      const tmpPath = `${cachePath}.${Date.now()}.tmp`
      let writtenBytes = 0
      const limiter = new Transform({
        transform(chunk, _encoding, callback) {
          writtenBytes += chunk.length
          if (writtenBytes > effectiveMaxSingleFileBytes) {
            controller.abort()
            callback(
              new Error(
                `Video exceeds maximum local cache size (${Math.round(effectiveMaxSingleFileBytes / MB)} MB)`
              )
            )
            return
          }
          callback(null, chunk)
        }
      })

      try {
        const nodeReadable = Readable.fromWeb(response.body as any)
        const fileStream = createWriteStream(tmpPath)
        await pipeline(nodeReadable, limiter, fileStream)
        if (writtenBytes === 0) {
          throw new Error('Downloaded video file is empty')
        }
        await fs.rename(tmpPath, cachePath)
        await evictMediaCacheLru(cacheDir, cachePath)
      } catch (err) {
        await fs.unlink(tmpPath).catch(() => {})
        throw err
      }
      return localMediaUrl
    })().finally(() => {
      inFlightVideoDownloads.delete(trimmed)
    })
    inFlightVideoDownloads.set(trimmed, downloadPromise)
  }

  const resolvedUrl = await downloadPromise
  return { url: resolvedUrl, cached: false }
}

function getMonitors(): MonitorInfo[] {
  const primaryId = screen.getPrimaryDisplay().id
  return screen.getAllDisplays().map((display) => ({
    id: display.id,
    label: display.label || `Display ${display.id}`,
    bounds: display.bounds,
    isPrimary: display.id === primaryId
  }))
}

/** Registers every renderer→main handler. Call once after `app.whenReady()`. */
export function registerIpcHandlers(
  getPendingAuthUrl?: () => string | null,
  getPowerBIHostUrl?: () => string
): void {
  ipcMain.handle('get-monitors', () => getMonitors())
  ipcMain.handle('get-app-version', () => app.getVersion())
  ipcMain.handle('get-system-info', () => ({
    computerName: os.hostname(),
    os: `${os.type()} ${os.release()}`
  }))
  ipcMain.handle('open-external', (_, url: string) => {
    import('electron').then(({ shell }) => shell.openExternal(url))
  })

  ipcMain.handle('stop-player', () => {
    stopPlayer()
  })

  ipcMain.handle('start-secondary-players', (_, assignments: Record<number, any>) => {
    startSecondaryPlayers(assignments)
  })

  ipcMain.handle('close-secondary-players', () => {
    stopSecondaryPlayers()
  })

  ipcMain.handle('get-pending-auth-url', () => {
    return getPendingAuthUrl ? getPendingAuthUrl() : null
  })

  ipcMain.handle('ensure-primary-window', () => {
    import('electron').then(({ BrowserWindow }) => {
      import('./index').then(({ createWindow }) => {
        const mainWindow = BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('monitorId='))
        if (!mainWindow || mainWindow.isDestroyed()) {
          createWindow()
        } else if (!mainWindow.isVisible()) {
          mainWindow.show()
        }
      })
    })
  })

  ipcMain.handle('logout-all', () => {
    import('electron').then(({ BrowserWindow }) => {
      stopSecondaryPlayers()
      const mainWindow = BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('monitorId='))
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('force-logout')
        if (!mainWindow.isVisible()) {
          mainWindow.show()
        }
      }
    })
  })

  ipcMain.handle('toggle-kiosk', (_, enabled: boolean) => {
    import('electron').then(({ BrowserWindow }) => {
      const mainWindow = BrowserWindow.getAllWindows()[0]
      if (mainWindow) {
        mainWindow.setFullScreen(enabled)
      }
    })
  })

  ipcMain.handle('minimize-window', (event) => {
    import('electron').then(({ BrowserWindow }) => {
      const win = BrowserWindow.fromWebContents(event.sender) || BrowserWindow.getAllWindows()[0]
      if (win) {
        if (win.isKiosk()) {
          win.setKiosk(false)
        }
        if (win.isFullScreen()) {
          win.setFullScreen(false)
        } else if (win.isMaximized()) {
          win.unmaximize()
        } else {
          win.minimize()
        }
      }
    })
  })

  ipcMain.handle('store-get', () => {
    // Stub to prevent frontend errors
    return null
  })

  ipcMain.handle('fetch-playlists', async (_, baseUrl: string, token: string) => {
    // Always use production since the backend is not running locally
    const url = 'https://tabrevolver.variabl.co/api/playlists'
    const response = await fetch(url, {
      headers: {
        'Authorization': `Bearer ${token}`,
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        'Pragma': 'no-cache'
      }
    })
    if (!response.ok) {
      throw new Error(`Failed to fetch playlists: ${response.status} ${response.statusText}`)
    }
    return response.json()
  })

  ipcMain.handle('sync-playlist', async (_, baseUrl: string, token: string, playlistId: string, tabs: any[]) => {
    const url = `https://tabrevolver.variabl.co/api/playlists/${playlistId}`
    const response = await fetch(url, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ tabs })
    })

    if (!response.ok) {
      throw new Error(`Failed to sync playlist: ${response.status} ${response.statusText}`)
    }
    return response.json()
  })

  ipcMain.handle('sync-device-screens', async (_, baseUrl: string, token: string, devicePayload: any, screensData: any[]) => {
    // Always use production since the backend is not running locally
    const url = 'https://tabrevolver.variabl.co/api/devices/sync'
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ devicePayload, screensData })
    })

    if (!response.ok) {
      const text = await response.text()
      throw new Error(`Failed to sync device and screens: ${response.status} ${response.statusText} - ${text}`)
    }
    return response.json()
  })

  ipcMain.handle('fetch-custom-token', async (_, baseUrl: string, token: string) => {
    // Always use production since the backend is not running locally
    const url = 'https://tabrevolver.variabl.co/api/auth/custom-token'
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      }
    })

    if (!response.ok) {
      const text = await response.text()
      throw new Error(`Failed to fetch custom token: ${response.status} ${response.statusText} - ${text}`)
    }
    return response.json()
  })

  ipcMain.handle('player-ready', (_, monitorId: number) => {
    markMonitorReady(monitorId)
  })

  ipcMain.handle('track-rotation', async (_, baseUrl: string, token: string, eventData: any) => {
    const url = 'https://tabrevolver.variabl.co/api/activity/rotation'
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify(eventData)
    })

    if (!response.ok) {
      const text = await response.text()
      throw new Error(`Failed to track rotation: ${response.status} ${response.statusText} - ${text}`)
    }
    return response.json()
  })

  ipcMain.handle('fetch-cached-pdf', async (_, url: string) => {
    return fetchAndCachePdf(url)
  })

  ipcMain.handle('cache-media-video', async (_, url: string) => {
    return cacheMediaVideo(url)
  })

  ipcMain.handle('get-media-cache-stats', async () => {
    return getMediaCacheStats()
  })

  ipcMain.handle('set-media-cache-config', async (_, patch: Partial<MediaCacheConfig>) => {
    await saveMediaCacheConfig(patch || {})
    const cacheDir = await getMediaCacheDir()
    await evictMediaCacheLru(cacheDir)
    return getMediaCacheStats()
  })

  ipcMain.handle('get-powerbi-host-url', () => {
    return getPowerBIHostUrl ? getPowerBIHostUrl() : ''
  })

  ipcMain.handle('fetch-powerbi-embed', async (_, token: string, payload: any) => {
    try {
      const response = await fetch(`${BACKEND_BASE_URL}/api/integrations/powerbi/embed-config`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'Cache-Control': 'no-cache, no-store, must-revalidate'
        },
        body: JSON.stringify(payload)
      })
      const body = await parseJsonOrText(response)
      if (!response.ok) {
        return { ok: false, status: response.status, errorBody: body }
      }
      return { ok: true, status: response.status, data: body }
    } catch (err: any) {
      return { ok: false, status: 0, errorBody: { error: err?.message || 'Network error' } }
    }
  })

  ipcMain.handle('fetch-google-sheet', async (_, token: string, payload: any) => {
    try {
      const response = await fetch(`${BACKEND_BASE_URL}/api/integrations/google/sheet-data`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'Cache-Control': 'no-cache, no-store, must-revalidate'
        },
        body: JSON.stringify(payload)
      })
      const body = await parseJsonOrText(response)
      if (!response.ok) {
        return { ok: false, status: response.status, errorBody: body }
      }
      return { ok: true, status: response.status, data: body }
    } catch (err: any) {
      return { ok: false, status: 0, errorBody: { error: err?.message || 'Network error' } }
    }
  })

  ipcMain.handle('fetch-m365-excel', async (_, token: string, payload: any) => {
    try {
      const encodedItem = encodeURIComponent(payload.itemId || '')
      const qs = new URLSearchParams()
      if (payload.playlistId) qs.set('playlistId', payload.playlistId)
      if (payload.sheetName) qs.set('sheet', payload.sheetName)
      if (payload.range) qs.set('range', payload.range)
      qs.set('refreshInterval', String(Math.min(3600, Math.max(30, payload.refreshInterval || 60))))
      if (payload.forceRefresh) qs.set('force', 'true')

      const response = await fetch(`${BACKEND_BASE_URL}/api/player/microsoft/excel/${encodedItem}?${qs.toString()}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          'Cache-Control': 'no-cache, no-store, must-revalidate'
        }
      })
      const body = await parseJsonOrText(response)
      if (!response.ok) {
        return { ok: false, status: response.status, errorBody: body }
      }
      return { ok: true, status: response.status, data: body }
    } catch (err: any) {
      return { ok: false, status: 0, errorBody: { error: err?.message || 'Network error' } }
    }
  })

  ipcMain.handle('fetch-m365-calendar', async (_, token: string, payload: any) => {
    try {
      const encodedCal = encodeURIComponent((payload.calendarId || 'primary').trim() || 'primary')
      const qs = new URLSearchParams()
      if (payload.playlistId) qs.set('playlistId', payload.playlistId)
      qs.set('daysAhead', String(payload.daysAhead || 7))
      qs.set('timeZone', (payload.timeZone || 'UTC').trim() || 'UTC')
      qs.set('refreshInterval', String(Math.min(3600, Math.max(30, payload.refreshInterval || 60))))
      if (payload.forceRefresh) qs.set('force', 'true')

      const response = await fetch(`${BACKEND_BASE_URL}/api/player/microsoft/calendar/${encodedCal}?${qs.toString()}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          'Cache-Control': 'no-cache, no-store, must-revalidate'
        }
      })
      const body = await parseJsonOrText(response)
      if (!response.ok) {
        return { ok: false, status: response.status, errorBody: body }
      }
      return { ok: true, status: response.status, data: body }
    } catch (err: any) {
      return { ok: false, status: 0, errorBody: { error: err?.message || 'Network error' } }
    }
  })

  ipcMain.handle('fetch-bbc-rss', async (_, feedId?: string, explicitUrl?: string) => {
    const articles = await fetchBbcRssFeed(feedId, explicitUrl)
    return { articles }
  })
}
