import { app, BrowserWindow, shell, session, protocol } from 'electron'
import { join, resolve } from 'path'
import { createReadStream } from 'fs'
import { readFile, stat } from 'fs/promises'
import http from 'http'
import { Readable } from 'stream'
import { is } from '@electron-toolkit/utils'
import { registerIpcHandlers } from './ipc'
import { autoUpdater } from 'electron-updater'

// Register custom local media protocol for zero-RAM-copy Range-streamed cached MP4 playback
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'variabl-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true
    }
  }
])

// Allow autoplay without user gesture — required for digital signage / kiosk mode.
// Must be set before app.whenReady().
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
app.commandLine.appendSwitch('disable-features', 'IsolateOrigins,site-per-process')
app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled')

let isQuitting = false
export const getIsQuitting = () => isQuitting

let localHostServer: http.Server | null = null
let localPowerBIHostUrl = ''

export const getLocalPowerBIHostUrl = () => localPowerBIHostUrl

const POWERBI_HOST_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body, #pbi-container {
      width: 100vw;
      height: 100vh;
      background: #0B0D10;
      overflow: hidden;
    }
    #pbi-container iframe {
      width: 100% !important;
      height: 100% !important;
      border: 0 !important;
      display: block !important;
    }
  </style>
  <script src="/powerbi-client.min.js"></script>
</head>
<body>
  <div id="pbi-container"></div>
  <script>
    (function() {
      var container = document.getElementById('pbi-container');
      var embedded = null;

      function notify(type, detail) {
        try {
          window.parent.postMessage({ source: 'variabl-pbi-host', type: type, detail: detail || null }, '*');
        } catch (e) {}
      }

      window.addEventListener('message', function(ev) {
        var msg = ev && ev.data;
        if (!msg || msg.target !== 'variabl-pbi-host') return;

        if (msg.type === 'setAccessToken') {
          if (embedded && embedded.setAccessToken && msg.accessToken) {
            embedded.setAccessToken(msg.accessToken).catch(function(err) {
              notify('error', (err && err.message) || 'Token refresh failed');
            });
          }
          return;
        }

        if (msg.type === 'init') {
          try {
            var pbiGlobal = window['powerbi-client'];
            var pbiService = window.powerbi;
            if (!pbiGlobal || !pbiService) {
              notify('error', 'Power BI client SDK failed to initialize');
              return;
            }
            var models = pbiGlobal.models;
            var isDashboard = String(msg.contentType || '').toLowerCase() === 'dashboard';
            var isEmbedToken = String(msg.tokenType || '').toLowerCase() === 'embed';
            var config = isDashboard ? {
              type: 'dashboard',
              id: msg.contentId,
              embedUrl: msg.embedUrl,
              accessToken: msg.accessToken,
              tokenType: isEmbedToken ? models.TokenType.Embed : models.TokenType.Aad,
              pageView: 'fitToWidth'
            } : {
              type: 'report',
              id: msg.contentId,
              embedUrl: msg.embedUrl,
              accessToken: msg.accessToken,
              tokenType: isEmbedToken ? models.TokenType.Embed : models.TokenType.Aad,
              pageName: msg.pageName || undefined,
              settings: {
                panes: {
                  filters: { visible: false },
                  pageNavigation: { visible: false }
                },
                navContentPaneEnabled: false,
                filterPaneEnabled: false,
                background: models.BackgroundType.Default,
                layoutType: models.LayoutType.FitToPage
              }
            };

            pbiService.reset(container);
            embedded = pbiService.embed(container, config);
            embedded.on('loaded', function() {
              notify('loaded');
            });
            embedded.on('rendered', function() {
              notify('rendered');
            });
            embedded.on('error', function(event) {
              var d = event && event.detail ? (event.detail.detailedMessage || event.detail.message || JSON.stringify(event.detail)) : 'Power BI embed error';
              notify('error', d);
            });
          } catch (e) {
            notify('error', (e && e.message) || 'Power BI initialization error');
          }
        }
      });

      notify('host-ready');
    })();
  </script>
</body>
</html>`

async function startLocalPowerBIHostServer(): Promise<void> {
  if (localHostServer) return
  let sdkBytes: Buffer | null = null
  const candidates = [
    join(__dirname, '../../resources/powerbi-client.min.js'),
    join(process.resourcesPath || '', 'powerbi-client.min.js')
  ]
  for (const candidate of candidates) {
    try {
      sdkBytes = await readFile(candidate)
      break
    } catch {
      // try next
    }
  }

  await new Promise<void>((resolveReady) => {
    const server = http.createServer((req, res) => {
      const pathname = (req.url || '/').split('?')[0]
      if (pathname === '/powerbi-client.min.js') {
        if (!sdkBytes) {
          res.writeHead(404)
          res.end('Not Found')
          return
        }
        res.writeHead(200, {
          'Content-Type': 'application/javascript; charset=utf-8',
          'Cache-Control': 'public, max-age=86400'
        })
        res.end(sdkBytes)
        return
      }
      if (pathname === '/powerbi-host.html') {
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store'
        })
        res.end(POWERBI_HOST_HTML)
        return
      }
      res.writeHead(404)
      res.end('Not Found')
    })

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      if (addr && typeof addr === 'object') {
        localPowerBIHostUrl = `http://localhost:${addr.port}/powerbi-host.html`
        console.log('[Main] Local Power BI host listening at', localPowerBIHostUrl)
      }
      localHostServer = server
      resolveReady()
    })

    server.on('error', (err) => {
      console.error('[Main] Local Power BI host server error:', err)
      resolveReady()
    })
  })
}

app.on('before-quit', () => {
  isQuitting = true
  try {
    localHostServer?.close()
  } catch {
    // ignore
  }
})

// Restart on uncaught exceptions in the main process
process.on('uncaughtException', (error) => {
  console.error('[Main] Uncaught Exception:', error)
  if (!isQuitting) {
    app.relaunch()
    app.exit(1)
  }
})

// Restart on render process crashes
app.on('render-process-gone', (event, webContents, details) => {
  console.error(`[Main] Render process gone. Reason: ${details.reason}`)
  if (!isQuitting && (details.reason === 'crashed' || details.reason === 'oom')) {
    app.relaunch()
    app.exit(1)
  }
})

// Restart on child process crashes
app.on('child-process-gone', (event, details) => {
  console.error(`[Main] Child process gone. Reason: ${details.reason}`)
  if (!isQuitting && (details.reason === 'crashed' || details.reason === 'oom')) {
    app.relaunch()
    app.exit(1)
  }
})

app.setName('Variabl')

export function loadDashboard(targetWin?: BrowserWindow, searchParams: string = '') {
  const win = targetWin || BrowserWindow.getAllWindows()[0]
  if (!win) return

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(`${process.env['ELECTRON_RENDERER_URL']}${searchParams}`)
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'), { search: searchParams })
  }
}

export function createWindow(): void {
  const win = new BrowserWindow({
    width: 1280,
    height: 720,
    minWidth: 900,
    minHeight: 670,
    show: false,
    backgroundColor: '#ffffff',
    titleBarStyle: 'hidden',
    icon: join(__dirname, '../../resources/icon.png'),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      webviewTag: true
    }
  })

  win.on('ready-to-show', () => {
    win.show()
    if (is.dev) {
      win.webContents.openDevTools({ mode: 'detach' })
    }
  })

  win.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  loadDashboard(win)
}

let pendingAuthUrl: string | null = null

if (process.defaultApp && process.argv.length >= 2) {
  app.setAsDefaultProtocolClient('tabrevolver', process.execPath, [resolve(process.argv[1])])
} else {
  app.setAsDefaultProtocolClient('tabrevolver')
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
  process.exit(0)
}

// Handle deep links (macOS)
app.on('open-url', (event, url) => {
  event.preventDefault()
  console.log('[Main] Received open-url:', url)
  pendingAuthUrl = url
  const mainWindow = BrowserWindow.getAllWindows()[0]
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
    mainWindow.webContents.send('auth-url', url)
  }
})

app.whenReady().then(async () => {
  // Stream locally cached MP4/PDF files from userData/media-cache with full HTTP Range support
  protocol.handle('variabl-media', async (request) => {
    try {
      const parsed = new URL(request.url)
      const fileName = parsed.pathname.replace(/^\/+/, '')
      if (!/^[a-f0-9]{64}\.(mp4|webm|mov|pdf)$/.test(fileName)) {
        return new Response('Forbidden', { status: 403 })
      }
      const cacheDir = join(app.getPath('userData'), 'media-cache')
      const fullPath = join(cacheDir, fileName)
      const fileStat = await stat(fullPath).catch(() => null)
      if (!fileStat || !fileStat.isFile()) {
        return new Response('Not Found', { status: 404 })
      }

      const fileSize = fileStat.size
      const contentType = fileName.endsWith('.mp4')
        ? 'video/mp4'
        : fileName.endsWith('.webm')
          ? 'video/webm'
          : fileName.endsWith('.mov')
            ? 'video/quicktime'
            : 'application/pdf'
      const rangeHeader = request.headers.get('range')

      if (rangeHeader) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim())
        if (!match) {
          return new Response('Invalid Range', { status: 416 })
        }
        const start = match[1] ? parseInt(match[1], 10) : 0
        const end = match[2] ? Math.min(parseInt(match[2], 10), fileSize - 1) : fileSize - 1
        if (isNaN(start) || isNaN(end) || start > end || start >= fileSize) {
          return new Response('Range Not Satisfiable', {
            status: 416,
            headers: { 'Content-Range': `bytes */${fileSize}` }
          })
        }
        const chunkSize = end - start + 1
        const nodeStream = createReadStream(fullPath, { start, end })
        const webStream = Readable.toWeb(nodeStream) as unknown as ReadableStream
        return new Response(webStream, {
          status: 206,
          headers: {
            'Content-Type': contentType,
            'Content-Length': String(chunkSize),
            'Content-Range': `bytes ${start}-${end}/${fileSize}`,
            'Accept-Ranges': 'bytes',
            'Cache-Control': 'private, max-age=86400'
          }
        })
      }

      const nodeStream = createReadStream(fullPath)
      const webStream = Readable.toWeb(nodeStream) as unknown as ReadableStream
      return new Response(webStream, {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Content-Length': String(fileSize),
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'private, max-age=86400'
        }
      })
    } catch (err) {
      console.error('[MediaProtocol] Failed serving cached file:', err)
      return new Response('Internal Server Error', { status: 500 })
    }
  })

  if (process.argv.includes('--reset') || process.env.RESET_DATA === 'true') {
    console.log('[Main] Factory Reset requested. Wiping all app data...')
    await session.defaultSession.clearStorageData()
  }
  // Global anti-embedding bypass for strict websites (Google, Amazon, etc.)
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const responseHeaders = { ...details.responseHeaders }

    // Strip headers that prevent embedding
    for (const key of Object.keys(responseHeaders)) {
      const lowerKey = key.toLowerCase()
      if (lowerKey === 'x-frame-options' || lowerKey === 'content-security-policy') {
        delete responseHeaders[key]
      }
    }

    callback({ cancel: false, responseHeaders })
  })

  // Spoof Referer/Origin for YouTube embeds (fixes Error 153 in production file:// builds)
  session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: ['*://*.youtube.com/*', '*://*.googlevideo.com/*', '*://*.youtube-nocookie.com/*'] },
    (details, callback) => {
      // Only spoof the top-level iframe/document requests. 
      // Spoofing internal XHR/fetch/ping requests breaks YouTube's internal CSRF/CORS.
      if (details.resourceType === 'subFrame' || details.resourceType === 'mainFrame') {
        details.requestHeaders['Referer'] = 'https://variabl.co/'
        details.requestHeaders['Origin'] = 'https://variabl.co'
      }
      callback({ requestHeaders: details.requestHeaders })
    }
  )

  // Spoof User Agent to disguise Electron environment
  const currentUserAgent = session.defaultSession.getUserAgent()
  const cleanUserAgent = currentUserAgent
    .replace(new RegExp(`Electron\\/([a-zA-Z0-9.-]+) `), '')
    .replace(new RegExp(`${app.name}\\/([a-zA-Z0-9.-]+) `), '')
    .replace(new RegExp(`variabl-player\\/([a-zA-Z0-9.-]+) `), '')
  
  app.userAgentFallback = cleanUserAgent
  session.defaultSession.setUserAgent(cleanUserAgent)

  // Set macOS dock icon in development/runtime
  if (process.platform === 'darwin') {
    const iconPath = join(__dirname, '../../resources/icon.png')
    try {
      app.dock?.setIcon(iconPath)
    } catch (e) {
      console.error('Failed to set dock icon:', e)
    }
  }

  app.on('web-contents-created', (_, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      console.log('[Main] webview requested popup for URL:', url)
      const mainWindow = BrowserWindow.getAllWindows()[0]

      let wasFullScreen = false
      if (mainWindow && mainWindow.isFullScreen()) {
        wasFullScreen = true
      }

      const createAuthWindow = () => {
        const authWindow = new BrowserWindow({
          width: 800,
          height: 650,
          alwaysOnTop: true,
          focusable: true,
          autoHideMenuBar: true,
          webPreferences: {
            session: contents.session // Use the SAME session partition as the webview
          }
        })

        authWindow.loadURL(url)

        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('auth-window-state', true)
        }

        authWindow.on('closed', () => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('auth-window-state', false)
            if (wasFullScreen) {
              mainWindow.setFullScreen(true)
            }
          }
        })

        authWindow.webContents.on('did-navigate', (_, navUrl) => {
          console.log('[Main] authWindow did-navigate to:', navUrl)
          if (navUrl.includes('mail.google.com') && !navUrl.includes('accounts.google.com')) {
            console.log('[Main] Closing auth window due to did-navigate matching mail.google.com')
            authWindow.close()
            contents.reload()
          }
        })
      }

      if (wasFullScreen && mainWindow) {
        mainWindow.once('leave-full-screen', () => {
          createAuthWindow()
        })
        mainWindow.setFullScreen(false)
      } else {
        createAuthWindow()
      }

      return { action: 'deny' }
    })
  })

  await startLocalPowerBIHostServer()

  registerIpcHandlers(
    () => {
      const url = pendingAuthUrl
      pendingAuthUrl = null
      console.log('[Main] Consumed pending auth URL:', url)
      return url
    },
    () => localPowerBIHostUrl
  )

  // Expose manual install-update
  import('electron').then(({ ipcMain }) => {
    ipcMain.handle('install-update', () => {
      console.log('[Main] Manual install-update triggered from renderer')
      // Pass false for isSilent so the NSIS progress bar is visible during the installation gap
      autoUpdater.quitAndInstall(false, true)
    })
  })

  // Autostart on machine login (Windows/macOS)
  if (!is.dev) {
    app.setLoginItemSettings({
      openAtLogin: true,
      openAsHidden: false, // You can set this to true if you want it to start silently in the background
    })
  }

  createWindow()

  // Setup auto-updater in production
  if (!is.dev) {
    // Set to true to see popup dialogs for updater events on Windows (set to false for production/customers)
    const DEBUG_UPDATER = false;

    autoUpdater.autoDownload = true
    autoUpdater.autoInstallOnAppQuit = true

    autoUpdater.on('update-downloaded', (info) => {
      console.log('[AutoUpdater] Update downloaded. Quitting and installing...', info.version)
      if (DEBUG_UPDATER) import('electron').then(({ dialog }) => dialog.showMessageBox({ message: `Update downloaded: ${info.version}` }))

      // Notify all open windows that an update is ready
      BrowserWindow.getAllWindows().forEach(win => {
        if (!win.isDestroyed()) {
          win.webContents.send('update-ready', info.version)
        }
      })
    })

    autoUpdater.on('checking-for-update', () => {
      console.log('[AutoUpdater] Checking for updates...')
      if (DEBUG_UPDATER) import('electron').then(({ dialog }) => dialog.showMessageBox({ message: "Checking for updates..." }))
    })

    autoUpdater.on('update-available', (info) => {
      console.log(`[AutoUpdater] Update available! New version: ${info.version}`)
      if (DEBUG_UPDATER) import('electron').then(({ dialog }) => dialog.showMessageBox({ message: `Update available! New version: ${info.version}` }))
    })

    autoUpdater.on('update-not-available', () => {
      console.log(`[AutoUpdater] App is up to date. Current version: ${app.getVersion()}`)
      if (DEBUG_UPDATER) import('electron').then(({ dialog }) => dialog.showMessageBox({ message: `App is up to date. Current version: ${app.getVersion()}` }))
    })

    autoUpdater.on('error', (err) => {
      console.error('[AutoUpdater] Error during update:', err)
      if (DEBUG_UPDATER) import('electron').then(({ dialog }) => dialog.showMessageBox({ message: `Updater Error: ${err.message}` }))
    })

    // Check immediately on startup
    autoUpdater.checkForUpdates().catch(err => {
      console.error('[AutoUpdater] Initial update check failed:', err)
    })

    // Check again every 5 minutes
    setInterval(() => {
      autoUpdater.checkForUpdates().catch(err => {
        console.error('[AutoUpdater] Scheduled update check failed:', err)
      })
    }, 5 * 60 * 1000)
  }

  app.on('activate', () => {
    const mainWindow = BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('monitorId='))
    if (!mainWindow) createWindow()
  })
})

// Handle deep links (Windows/Linux)
app.on('second-instance', (event, commandLine) => {
  const mainWindow = BrowserWindow.getAllWindows()[0]
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()

    // The url is usually the last argument
    const url = commandLine.pop()
    if (url) {
      console.log('[Main] Received second-instance URL:', url)
      pendingAuthUrl = url
      mainWindow.webContents.send('auth-url', url)
    }
  }
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
