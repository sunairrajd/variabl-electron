import { PlaylistTab } from '@/stores/useAppStore'
import { useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import * as pdfjsLib from 'pdfjs-dist'
import * as pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs'
import pdfWorkerRaw from 'pdfjs-dist/build/pdf.worker.min.mjs?raw'
import SlideUnavailableFallback from './SlideUnavailableFallback'

// Production Electron loads the renderer over `file://`, where Chromium blocks
// `new Worker('file:///...pdf.worker.min.mjs')` with a SecurityError.
// Setting BOTH a Blob URL worker AND `globalThis.pdfjsWorker` (pdf.js's built-in
// main-thread fallback) ensures PDFs render reliably in dev AND packaged builds.
;(globalThis as unknown as { pdfjsWorker?: unknown }).pdfjsWorker = pdfjsWorker
try {
  const workerBlob = new Blob([pdfWorkerRaw], { type: 'text/javascript' })
  pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(workerBlob)
} catch {
  // globalThis.pdfjsWorker fallback handles rendering automatically
}

interface Props {
  tab: PlaylistTab
  isActive: boolean
  onReady: () => void
  onFail: () => void
}

// In-memory cache of rendered PDF page data URLs so slide rotations are instantaneous
const renderedPageCache = new Map<string, string>()

async function loadPdfBytes(url: string): Promise<Uint8Array> {
  if (typeof window !== 'undefined' && window.electronAPI?.invoke) {
    const res = await window.electronAPI.invoke('fetch-cached-pdf', url)
    return res.data instanceof Uint8Array ? res.data : new Uint8Array(res.data)
  }
  const resp = await fetch(url)
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status}`)
  }
  return new Uint8Array(await resp.arrayBuffer())
}

export default function PdfRenderer({ tab, onReady, onFail }: Props) {
  const url = (tab.url || '').trim()
  const pageNumber = Math.max(1, tab.pdf?.pageNumber || 1)
  const fit = tab.pdf?.fit || (tab.scale === 'fill' ? 'fill' : 'fit')
  const bgColor = tab.pdf?.backgroundColor || tab.backgroundColor || '#000000'
  const cacheKey = `${url}::p${pageNumber}`

  const [pageDataUrl, setPageDataUrl] = useState<string | null>(() => renderedPageCache.get(cacheKey) || null)
  const [error, setError] = useState<string | null>(null)
  const [retryTick, setRetryTick] = useState(0)

  const onReadyRef = useRef(onReady)
  const onFailRef = useRef(onFail)
  useEffect(() => {
    onReadyRef.current = onReady
    onFailRef.current = onFail
  }, [onReady, onFail])

  useEffect(() => {
    if (!error || pageDataUrl) return
    const timer = setTimeout(() => setRetryTick((t) => t + 1), 30_000)
    return () => clearTimeout(timer)
  }, [error, pageDataUrl])

  useEffect(() => {
    let cancelled = false

    const renderPage = async () => {
      if (!url) {
        setError('No PDF URL configured for this slide.')
        onFailRef.current()
        return
      }

      const cachedImg = renderedPageCache.get(cacheKey)
      if (cachedImg) {
        setPageDataUrl(cachedImg)
        setError(null)
        onReadyRef.current()
        return
      }

      if (retryTick === 0) {
        setError(null)
      }
      let loadingTask: any = null
      try {
        const bytes = await loadPdfBytes(url)
        if (cancelled) return

        loadingTask = pdfjsLib.getDocument({
          data: bytes.slice(0),
          useSystemFonts: true
        })
        const pdfDoc = await loadingTask.promise
        if (cancelled) return

        const clampedPage = Math.min(Math.max(1, pageNumber), pdfDoc.numPages)
        const page = await pdfDoc.getPage(clampedPage)
        if (cancelled) return

        const baseViewport = page.getViewport({ scale: 1 })
        const maxDim = 2160
        const scale = Math.min(maxDim / baseViewport.width, maxDim / baseViewport.height, 3)
        const viewport = page.getViewport({ scale: Math.max(0.75, scale) })

        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(viewport.width))
        canvas.height = Math.max(1, Math.round(viewport.height))
        const ctx = canvas.getContext('2d')
        if (!ctx) throw new Error('Canvas 2D context unavailable')

        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, canvas.width, canvas.height)

        await page.render({ canvasContext: ctx, viewport, canvas }).promise
        page.cleanup()

        if (cancelled) return
        const dataUrl = canvas.toDataURL('image/png')
        if (renderedPageCache.size > 40) {
          const oldestKey = renderedPageCache.keys().next().value
          if (oldestKey) renderedPageCache.delete(oldestKey)
        }
        renderedPageCache.set(cacheKey, dataUrl)
        setPageDataUrl(dataUrl)
        onReadyRef.current()
      } catch (err: any) {
        if (!cancelled) {
          console.error('[PdfRenderer] Failed to render PDF page:', err)
          setError(`Unable to load PDF page ${pageNumber}.`)
          onFailRef.current()
        }
      } finally {
        if (loadingTask) {
          try {
            await loadingTask.destroy()
          } catch {
            // ignore cleanup error
          }
        }
      }
    }

    renderPage()

    return () => {
      cancelled = true
    }
  }, [cacheKey, url, pageNumber, retryTick])

  return (
    <div
      className="w-full h-full overflow-hidden flex items-center justify-center relative"
      style={{ backgroundColor: bgColor }}
    >
      {pageDataUrl ? (
        <img
          src={pageDataUrl}
          alt={tab.title || `PDF Page ${pageNumber}`}
          className={fit === 'fill' ? 'w-full h-full object-cover' : 'w-full h-full object-contain'}
        />
      ) : error ? (
        <SlideUnavailableFallback
          slideTitle={tab.title || 'PDF Document'}
          fixHint="Check that this PDF is still in your Variabl Media Library and this device is online."
        />
      ) : (
        <div className="flex flex-col items-center gap-3 text-white/80">
          <Loader2 className="w-8 h-8 animate-spin text-[#DAFA51]" />
          <span className="text-sm">Loading PDF…</span>
        </div>
      )}
    </div>
  )
}
