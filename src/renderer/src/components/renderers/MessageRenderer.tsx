import { PlaylistTab } from '@/stores/useAppStore'
import { useEffect, useRef } from 'react'

interface Props {
  tab: PlaylistTab
  isActive: boolean
  onReady: () => void
  onFail: () => void
}

const FONT_SIZE_MULTIPLIER: Record<string, number | null> = {
  auto: null,
  sm: 0.06,
  md: 0.085,
  lg: 0.115,
  xl: 0.15,
}

const FONT_FAMILY_CSS: Record<string, string> = {
  sans: 'Geist, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  serif: 'Georgia, Cambria, "Times New Roman", Times, serif',
  mono: '"Geist Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
}

const FONT_WEIGHT_CSS: Record<string, number> = {
  normal: 400,
  medium: 500,
  bold: 700,
}

function hexToRgb(hex: string): [number, number, number] | null {
  const cleaned = hex.replace('#', '').trim()
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) return null
  return [
    parseInt(cleaned.slice(0, 2), 16),
    parseInt(cleaned.slice(2, 4), 16),
    parseInt(cleaned.slice(4, 6), 16),
  ]
}

function isDarkHex(hex: string): boolean {
  const rgb = hexToRgb(hex)
  if (!rgb) return true
  const [r, g, b] = rgb.map((c) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.45
}

function hexWithAlpha(hex: string, alpha: number): string {
  const rgb = hexToRgb(hex)
  if (!rgb) return `rgba(255, 255, 255, ${alpha})`
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`
}

export default function MessageRenderer({ tab, onReady }: Props) {
  const onReadyRef = useRef(onReady)

  useEffect(() => {
    onReadyRef.current = onReady
  }, [onReady])

  useEffect(() => {
    onReadyRef.current()
  }, [])

  const bodyText = tab.message || tab.title || ''
  const showTitle = Boolean(tab.showTitle && tab.title && tab.message)
  const emojiText = tab.emoji?.trim() || ''
  const eyebrowText = tab.eyebrow?.trim() || ''

  const backgroundColor = tab.backgroundColor || '#000000'
  const backgroundColorEnd = tab.backgroundColorEnd || backgroundColor
  const backgroundType = tab.backgroundType || 'solid'
  const fontColor = tab.fontColor || '#ffffff'
  const accentColor = tab.accentColor || fontColor
  const fontSize = tab.fontSize || 'auto'
  const fontFamily = tab.fontFamily || 'sans'
  const fontWeight = tab.fontWeight || 'medium'
  const textAlign = tab.textAlign || 'center'
  const verticalAlign = tab.verticalAlign || 'center'
  const layout = tab.layout === 'card' ? 'card' : 'clean'

  const combinedLength = (showTitle ? tab.title.length : 0) + bodyText.length || 1
  const autoScale = Math.max(0.052, 0.115 - Math.max(0, combinedLength - 18) * 0.00048)
  const baseBodyScale = FONT_SIZE_MULTIPLIER[fontSize] ?? autoScale
  const bodyScale = showTitle ? baseBodyScale * 0.82 : baseBodyScale
  const titleScale = Math.min(0.16, baseBodyScale * 1.28)
  const eyebrowScale = Math.max(0.028, Math.min(0.048, baseBodyScale * 0.46))

  const backgroundStyle =
    backgroundType === 'gradient' && tab.backgroundColorEnd
      ? `linear-gradient(135deg, ${backgroundColor} 0%, ${backgroundColorEnd} 100%)`
      : backgroundColor

  const verticalAlignClass =
    verticalAlign === 'top'
      ? 'justify-start'
      : verticalAlign === 'bottom'
      ? 'justify-end'
      : 'justify-center'

  const horizontalItemsClass =
    textAlign === 'left'
      ? 'items-start text-left'
      : textAlign === 'right'
      ? 'items-end text-right'
      : 'items-center text-center'

  const darkBg = isDarkHex(backgroundColor)

  return (
    <div
      className="w-full h-full flex flex-col relative overflow-hidden"
      style={{
        background: backgroundStyle,
        color: fontColor,
        fontFamily: FONT_FAMILY_CSS[fontFamily] || FONT_FAMILY_CSS.sans,
        containerType: 'size',
        wordBreak: 'break-word',
      }}
    >
      <div
        className={`w-full h-full flex flex-col ${verticalAlignClass} ${horizontalItemsClass}`}
        style={{ padding: 'clamp(24px, 7cqmin, 80px)' }}
      >
        <div
          className={`w-full flex flex-col ${horizontalItemsClass}`}
          style={{
            maxWidth: layout === 'card' ? '88%' : '94%',
            gap: 'clamp(10px, 2.2cqmin, 28px)',
            ...(layout === 'card'
              ? {
                  backgroundColor: darkBg
                    ? 'rgba(255, 255, 255, 0.10)'
                    : 'rgba(255, 255, 255, 0.80)',
                  border: `1px solid ${hexWithAlpha(accentColor, 0.35)}`,
                  borderRadius: 'clamp(16px, 3.2cqmin, 32px)',
                  padding: 'clamp(24px, 5.5cqmin, 56px)',
                  backdropFilter: 'blur(12px)',
                  boxShadow: '0 12px 32px rgba(0, 0, 0, 0.16)',
                }
              : {}),
          }}
        >
          {emojiText && (
            <div
              className="leading-none select-none"
              style={{
                fontSize: 'clamp(36px, 12cqmin, 96px)',
                lineHeight: 1.05,
              }}
            >
              {emojiText}
            </div>
          )}

          {eyebrowText && (
            <div
              className="inline-flex items-center uppercase tracking-[0.14em] font-semibold rounded-full"
              style={{
                fontSize: `calc(min(100cqw, 100cqh) * ${eyebrowScale})`,
                lineHeight: 1.2,
                padding: '0.45em 1.05em',
                color: accentColor,
                backgroundColor: hexWithAlpha(accentColor, 0.16),
                border: `1px solid ${hexWithAlpha(accentColor, 0.35)}`,
              }}
            >
              {eyebrowText}
            </div>
          )}

          {showTitle && (
            <div
              className="max-w-full break-words whitespace-pre-wrap"
              style={{
                fontSize: `calc(min(100cqw, 100cqh) * ${titleScale})`,
                fontWeight: 700,
                lineHeight: 1.15,
                letterSpacing: '-0.02em',
              }}
            >
              {tab.title}
            </div>
          )}

          <div
            className="max-w-full break-words whitespace-pre-wrap"
            style={{
              fontSize: `calc(min(100cqw, 100cqh) * ${bodyScale})`,
              fontWeight: FONT_WEIGHT_CSS[fontWeight] || 500,
              lineHeight: 1.32,
              opacity: showTitle ? 0.9 : 1,
            }}
          >
            {bodyText}
          </div>
        </div>
      </div>
    </div>
  )
}
