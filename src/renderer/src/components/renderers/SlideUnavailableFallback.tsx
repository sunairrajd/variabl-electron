import { RefreshCw, Tv } from 'lucide-react'

interface SlideUnavailableFallbackProps {
  slideTitle?: string
  fixHint: string
}

/**
 * Calm, neutral signage fallback displayed when a slide or app cannot be rendered.
 * Avoids red error styling so displays in offices/lobbies stay composed while the
 * player retries automatically in the background.
 */
export default function SlideUnavailableFallback({
  slideTitle,
  fixHint,
}: SlideUnavailableFallbackProps) {
  const cleanTitle = (slideTitle || '').trim()

  return (
    <div
      className="w-full h-full flex items-center justify-center p-10 bg-[#0C0F14] select-none"
      style={{ fontFamily: 'Geist, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' }}
    >
      <div className="w-full max-w-[600px] rounded-3xl bg-[#141923] border border-white/10 px-10 py-9 flex flex-col items-center text-center shadow-2xl">
        <div className="w-14 h-14 rounded-2xl bg-white/[0.06] border border-white/10 flex items-center justify-center mb-4">
          <Tv className="w-6 h-6 text-slate-300" strokeWidth={1.75} />
        </div>

        {cleanTitle && (
          <p className="text-xs font-medium text-slate-400 truncate max-w-full mb-2">
            {cleanTitle}
          </p>
        )}

        <h2 className="text-[22px] font-semibold text-slate-50 leading-snug">
          This content can&rsquo;t be displayed right now.
        </h2>

        <div className="mt-2.5 flex items-center justify-center gap-2 text-sm text-slate-300">
          <span className="w-4 h-4 rounded-full bg-white/10 inline-flex items-center justify-center shrink-0">
            <RefreshCw className="w-2.5 h-2.5 text-slate-300" />
          </span>
          <span>The display will retry automatically.</span>
        </div>

        {fixHint && (
          <div className="mt-5 px-4 py-3 rounded-xl bg-white/[0.045] border border-white/[0.08] text-[13px] text-slate-400 leading-relaxed max-w-full">
            {fixHint}
          </div>
        )}
      </div>
    </div>
  )
}
