import { auth } from '@/lib/firebase'
import { useAuthStore } from '@/stores/useAuthStore'

/**
 * Returns a fresh Firebase ID token for calling authenticated Variabl player endpoints
 * (`powerbi/embed-config`, `google/sheet-data`, `player/microsoft/excel`, `player/microsoft/calendar`).
 *
 * Prefers Firebase Auth SDK's live session token (which auto-refreshes before expiry),
 * and falls back to `useAuthStore.deviceToken` / `refreshAuthToken()` so both primary
 * and secondary monitor windows always have valid credentials.
 */
export async function getFreshPlayerToken(forceRefresh = false): Promise<string | null> {
  try {
    if (auth.currentUser) {
      const token = await auth.currentUser.getIdToken(forceRefresh)
      if (token) return token
    }
  } catch (err) {
    console.warn('[PlayerAuth] Failed to read Firebase currentUser token:', err)
  }

  const store = useAuthStore.getState()
  if (forceRefresh) {
    const refreshed = await store.refreshAuthToken()
    if (refreshed) return refreshed
  }

  if (store.deviceToken) {
    return store.deviceToken
  }

  return await store.refreshAuthToken()
}

export interface BackendApiResponse<T = any> {
  ok: boolean
  status: number
  data?: T
  errorBody?: {
    error?: string
    code?: string
    requiresReconnect?: boolean
  }
}

/**
 * Executes an authenticated IPC call against the Variabl backend and retries once with a
 * force-refreshed Firebase ID token if the server responds with HTTP 401 UNAUTHORIZED.
 */
export async function callWithFreshToken<T>(
  runner: (token: string) => Promise<BackendApiResponse<T>>
): Promise<BackendApiResponse<T>> {
  const token = await getFreshPlayerToken(false)
  if (!token) {
    return {
      ok: false,
      status: 401,
      errorBody: { code: 'UNAUTHORIZED', error: 'Display authentication is unavailable.' }
    }
  }

  const first = await runner(token)
  if (!first.ok && first.status === 401 && first.errorBody?.requiresReconnect !== true) {
    const freshToken = await getFreshPlayerToken(true)
    if (freshToken && freshToken !== token) {
      return await runner(freshToken)
    }
  }

  return first
}
