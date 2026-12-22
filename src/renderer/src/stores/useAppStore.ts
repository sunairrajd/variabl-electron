import { create } from 'zustand'

/** Top-level screen the app is currently showing. */
export type AppView = 'player' | 'onboarding' | 'inactive'

export interface PlaylistTab {
  interval: number;
  infiniteDuration?: boolean;
  title: string;
  type: string;
  url: string;
  zoom?: number;
  scroll?: {
    enabled: boolean;
    position: number;
  };
  reloadOnRotate?: boolean;
  mute?: boolean;
  thumbnailURL?: string;
  faviconURL?: string;
  backgroundColor?: string;
  fontColor?: string;
  scale?: string;
  message?: string;
  emoji?: string;
  showTitle?: boolean;
  eyebrow?: string;
  fontSize?: 'auto' | 'sm' | 'md' | 'lg' | 'xl';
  fontFamily?: 'sans' | 'serif' | 'mono';
  fontWeight?: 'normal' | 'medium' | 'bold';
  textAlign?: 'left' | 'center' | 'right';
  verticalAlign?: 'top' | 'center' | 'bottom';
  layout?: 'clean' | 'card';
  backgroundType?: 'solid' | 'gradient';
  backgroundColorEnd?: string;
  accentColor?: string;
  weather?: {
    location: string;
    unit: 'c' | 'f';
    layout: 'temperature' | 'sentence';
    forecast: 'none' | 'hourly' | 'daily';
    language: string;
    font: 'geist' | 'poppins' | 'inter' | 'serif' | 'mono';
    textColor: string;
    showAqi: boolean;
  };
  powerbi?: {
    authType?: 'delegated' | 'service_principal' | 'public';
    integrationId?: string;
    contentType?: 'report' | 'dashboard';
    contentId?: string;
    workspaceId?: string;
    workspaceName?: string;
    embedUrl?: string | null;
    webUrl?: string | null;
  };
  pdf?: {
    fileName?: string;
    pageNumber?: number;
    totalPages?: number;
    fit?: 'fit' | 'fill';
    backgroundColor?: string;
  };
}

export interface Playlist {
  id: string
  userId: string
  name: string
  tabs: PlaylistTab[]
  defaultInterval: number
  rotationType?: string
  emoji?: string
  orientation?: string
  transition?: {
    type: 'fade' | 'slide'
    duration: number
  }
}

interface AppState {
  currentView: AppView
  selectedMonitorId: number | null
  selectedPlaylist: Playlist | null
  monitorAssignments: Record<number, Playlist | null>
  skipCountdown: boolean
  navigate: (view: AppView) => void
  setSelectedMonitorId: (id: number | null) => void
  setSelectedPlaylist: (playlist: Playlist | null) => void
  setMonitorAssignments: (assignments: Record<number, Playlist | null>) => void
  setSkipCountdown: (skip: boolean) => void
  isUpdateReady: boolean
  setUpdateReady: (ready: boolean) => void
  updateCountdown: number
  setUpdateCountdown: (count: number) => void
  decrementUpdateCountdown: () => void
}

export const useAppStore = create<AppState>((set) => ({
  currentView: 'onboarding',
  selectedMonitorId: null,
  selectedPlaylist: null,
  monitorAssignments: {},
  skipCountdown: false,
  navigate: (currentView) => set({ currentView }),
  setSelectedMonitorId: (selectedMonitorId) => set({ selectedMonitorId }),
  setSelectedPlaylist: (selectedPlaylist) => set({ selectedPlaylist }),
  setMonitorAssignments: (monitorAssignments) => set({ monitorAssignments }),
  setSkipCountdown: (skipCountdown) => set({ skipCountdown }),
  isUpdateReady: false,
  setUpdateReady: (isUpdateReady) => set({ isUpdateReady }),
  updateCountdown: 120,
  setUpdateCountdown: (updateCountdown) => set({ updateCountdown }),
  decrementUpdateCountdown: () => set((state) => ({ updateCountdown: Math.max(0, state.updateCountdown - 1) }))
}))
