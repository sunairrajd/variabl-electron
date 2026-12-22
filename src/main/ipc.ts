import { app, ipcMain, screen } from 'electron'
import type { MonitorInfo } from '../shared/ipc'
import { stopPlayer, startSecondaryPlayers, stopSecondaryPlayers, markMonitorReady } from './player'

import os from 'os'
import path from 'path'
import fs from 'fs/promises'
import crypto from 'crypto'

const PDF_CACHE_MAX_BYTES = 300 * 1024 * 1024 // 300 MB bounded LRU disk cache (PDFs + MP4 videos)
const PDF_SINGLE_MAX_BYTES = 60 * 1024 * 1024 // 60 MB per file safety cap
const inFlightPdfDownloads = new Map<string, Promise<Buffer>>()
const inFlightVideoDownloads = new Map<string, Promise<string>>()

async function getPdfCacheDir(): Promise<string> {
  const dir = path.join(app.getPath('userData'), 'media-cache')
  await fs.mkdir(dir, { recursive: true })
  return dir
}

async function evictPdfCacheLru(dir: string, protectedPath?: string): Promise<void> {
  try {
    const names = await fs.readdir(dir)
    const entries: Array<{ fullPath: string; size: number; mtimeMs: number }> = []
    let totalBytes = 0
    for (const name of names) {
      if (name.endsWith('.tmp')) continue
      const fullPath = path.join(dir, name)
      const stat = await fs.stat(fullPath).catch(() => null)
      if (!stat || !stat.isFile()) continue
      totalBytes += stat.size
      entries.push({ fullPath, size: stat.size, mtimeMs: stat.mtimeMs })
    }
    if (totalBytes <= PDF_CACHE_MAX_BYTES) return
    entries.sort((a, b) => a.mtimeMs - b.mtimeMs)
    for (const entry of entries) {
      if (totalBytes <= PDF_CACHE_MAX_BYTES) break
      if (protectedPath && entry.fullPath === protectedPath) continue
      await fs.unlink(entry.fullPath).catch(() => {})
      totalBytes -= entry.size
    }
  } catch {
    // Non-fatal LRU eviction failure
  }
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

  const cacheDir = await getPdfCacheDir()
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
      const response = await fetch(trimmed)
      if (!response.ok) {
        throw new Error(`Failed to fetch PDF (${response.status})`)
      }
      const lenHeader = response.headers.get('content-length')
      if (lenHeader && Number(lenHeader) > PDF_SINGLE_MAX_BYTES) {
        throw new Error('PDF exceeds maximum cache size')
      }
      const arrayBuf = await response.arrayBuffer()
      if (arrayBuf.byteLength === 0 || arrayBuf.byteLength > PDF_SINGLE_MAX_BYTES) {
        throw new Error('PDF file is empty or exceeds maximum cache size')
      }
      const buf = Buffer.from(arrayBuf)
      const tmpPath = `${cachePath}.${Date.now()}.tmp`
      try {
        await fs.writeFile(tmpPath, buf)
        await fs.rename(tmpPath, cachePath)
        await evictPdfCacheLru(cacheDir, cachePath)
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

  const cacheDir = await getPdfCacheDir()
  const hash = crypto.createHash('sha256').update(trimmed).digest('hex')
  const fileName = `${hash}.mp4`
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

  // 2. Single-flight deduplication across windows / tabs
  let downloadPromise = inFlightVideoDownloads.get(trimmed)
  if (!downloadPromise) {
    downloadPromise = (async () => {
      const response = await fetch(trimmed)
      if (!response.ok) {
        throw new Error(`Failed to fetch MP4 video (${response.status})`)
      }
      const lenHeader = response.headers.get('content-length')
      if (lenHeader && Number(lenHeader) > PDF_SINGLE_MAX_BYTES) {
        throw new Error('Video exceeds maximum local cache size (60 MB)')
      }
      const arrayBuf = await response.arrayBuffer()
      if (arrayBuf.byteLength === 0 || arrayBuf.byteLength > PDF_SINGLE_MAX_BYTES) {
        throw new Error('Video is empty or exceeds maximum local cache size')
      }
      const tmpPath = `${cachePath}.${Date.now()}.tmp`
      try {
        await fs.writeFile(tmpPath, Buffer.from(arrayBuf))
        await fs.rename(tmpPath, cachePath)
        await evictPdfCacheLru(cacheDir, cachePath)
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
export function registerIpcHandlers(getPendingAuthUrl?: () => string | null): void {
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
}
