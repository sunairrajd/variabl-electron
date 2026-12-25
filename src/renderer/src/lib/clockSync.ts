import type { Playlist, PlaylistTab } from '@/stores/useAppStore'

export const CLOCK_SYNC_STORAGE_KEY = 'variabl_clock_sync_enabled'

export interface SyncSlot {
  index: number
  startMs: number
  endMs: number
  durationMs: number
}

export interface SyncTimeline {
  slots: SyncSlot[]
  totalDurationMs: number
}

export interface AlignedSlotState {
  index: number
  nextIndex: number
  /** Milliseconds elapsed within the active slot at `nowMs`. */
  offsetMs: number
  /** Milliseconds remaining until the next global boundary. */
  remainingMs: number
  /** Epoch ms when the active slot began. */
  slotStartMs: number
  /** Epoch ms when the active slot ends. */
  slotEndMs: number
  /** Monotonic cycle index (`Math.floor(nowMs / totalDurationMs)`). */
  cycleNumber: number
}

/**
 * Returns the fixed duration in milliseconds for a playlist tab, or `null` if
 * the tab has infinite duration (which disables deterministic cycle alignment).
 */
export function getTabDurationMs(playlist: Playlist, tab: PlaylistTab): number | null {
  if (!tab || tab.infiniteDuration || tab.interval === -1) {
    return null
  }
  const isYouTube = tab.type === 'youtube' || Boolean(tab.faviconURL?.includes('youtube.com'))
  const isFixed = playlist.rotationType === 'fixed'
  const seconds = isYouTube
    ? tab.interval || 30
    : isFixed
      ? playlist.defaultInterval || 30
      : tab.interval || playlist.defaultInterval || 30

  return Math.max(1000, Math.round(seconds * 1000))
}

/**
 * Builds a deterministic slot timeline for a playlist. Returns `null` if the
 * playlist is empty or contains any infinite-duration slide.
 */
export function buildSyncTimeline(playlist: Playlist | null | undefined): SyncTimeline | null {
  if (!playlist?.tabs || playlist.tabs.length === 0) return null

  const slots: SyncSlot[] = []
  let cursor = 0

  for (let i = 0; i < playlist.tabs.length; i++) {
    const durationMs = getTabDurationMs(playlist, playlist.tabs[i])
    if (durationMs === null) {
      return null
    }
    slots.push({
      index: i,
      startMs: cursor,
      endMs: cursor + durationMs,
      durationMs
    })
    cursor += durationMs
  }

  if (cursor <= 0) return null
  return { slots, totalDurationMs: cursor }
}

/**
 * Computes which slide should be active at `nowMs` using `nowMs % totalDurationMs`
 * so any number of NTP-synced displays running the same playlist stay aligned
 * with zero coordinator network traffic.
 */
export function getAlignedSlot(
  timeline: SyncTimeline,
  nowMs: number = Date.now(),
  minRemainingMs: number = 250
): AlignedSlotState {
  const cycleMs = timeline.totalDurationMs
  const posInCycleMs = ((nowMs % cycleMs) + cycleMs) % cycleMs
  const cycleNumber = Math.floor(nowMs / cycleMs)

  let active = timeline.slots[timeline.slots.length - 1]
  for (const slot of timeline.slots) {
    if (posInCycleMs >= slot.startMs && posInCycleMs < slot.endMs) {
      active = slot
      break
    }
  }

  const offsetMs = posInCycleMs - active.startMs
  const remainingMs = active.endMs - posInCycleMs
  const slotStartMs = nowMs - offsetMs
  const slotEndMs = nowMs + remainingMs

  // Guard against boundary jitter: if a timer wakes slightly early (<250ms left),
  // snap directly to the incoming slot rather than flashing the outgoing one.
  if (timeline.slots.length > 1 && remainingMs < minRemainingMs) {
    const nextIdx = (active.index + 1) % timeline.slots.length
    const nextSlot = timeline.slots[nextIdx]
    const nextSlotStartMs = slotEndMs
    const nextSlotEndMs = nextSlotStartMs + nextSlot.durationMs
    return {
      index: nextSlot.index,
      nextIndex: (nextSlot.index + 1) % timeline.slots.length,
      offsetMs: 0,
      remainingMs: nextSlotEndMs - nowMs,
      slotStartMs: nextSlotStartMs,
      slotEndMs: nextSlotEndMs,
      cycleNumber: Math.floor((nextSlotStartMs + 1) / cycleMs)
    }
  }

  return {
    index: active.index,
    nextIndex: (active.index + 1) % timeline.slots.length,
    offsetMs,
    remainingMs,
    slotStartMs,
    slotEndMs,
    cycleNumber
  }
}

export function getStoredClockSyncPreference(): boolean {
  try {
    const raw = localStorage.getItem(CLOCK_SYNC_STORAGE_KEY)
    if (raw === null) return true
    return raw !== 'false'
  } catch {
    return true
  }
}

export function saveClockSyncPreference(enabled: boolean): void {
  try {
    localStorage.setItem(CLOCK_SYNC_STORAGE_KEY, enabled ? 'true' : 'false')
  } catch {
    // ignore storage errors
  }
}

export function isClockSyncEnabled(playlist: Playlist | null | undefined, localPreference: boolean): boolean {
  if (!playlist) return false
  if (typeof playlist.syncPlayback === 'boolean') return playlist.syncPlayback
  if (typeof playlist.clockSync === 'boolean') return playlist.clockSync
  return localPreference
}
