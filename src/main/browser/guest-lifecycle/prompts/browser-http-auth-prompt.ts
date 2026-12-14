import type { BrowserHttpAuthCredentials } from '../../../../shared/browser/prompts/browser-http-auth'
import { browserManager } from '../manager/browser-manager'
import { browserPagePromptOrigin, openBrowserPagePrompt } from './browser-page-prompts'

type ProgrammedGuestHttpAuth = {
  origin: string | null
  username: string
  password: string
}

const programmedCredentialsByGuestId = new Map<number, ProgrammedGuestHttpAuth>()
const programmedCleanupAttachedGuestIds = new Set<number>()

export function setBrowserGuestHttpAuthCredentials(
  guest: Electron.WebContents,
  username: string,
  password: string
): { ok: true; origin: string | null } {
  const origin = browserPagePromptOrigin(guest.getURL())
  programmedCredentialsByGuestId.set(guest.id, { origin, username, password })
  if (!programmedCleanupAttachedGuestIds.has(guest.id)) {
    programmedCleanupAttachedGuestIds.add(guest.id)
    guest.once('destroyed', () => {
      clearBrowserGuestHttpAuthCredentials(guest.id)
    })
  }
  return { ok: true, origin }
}

export function clearBrowserGuestHttpAuthCredentials(guestWebContentsId: number): void {
  programmedCredentialsByGuestId.delete(guestWebContentsId)
  programmedCleanupAttachedGuestIds.delete(guestWebContentsId)
}

function parseCredentials(value: unknown): BrowserHttpAuthCredentials | undefined {
  if (
    typeof value === 'object' &&
    value !== null &&
    'username' in value &&
    'password' in value &&
    typeof value.username === 'string' &&
    typeof value.password === 'string'
  ) {
    return { username: value.username, password: value.password }
  }
  return undefined
}

/** Leaving login unhandled lets Electron cancel the authentication challenge. */
export function handleBrowserGuestLogin(
  event: { preventDefault(): void },
  guest: Electron.WebContents | null,
  details: Electron.AuthenticationResponseDetails,
  authInfo: Electron.AuthInfo,
  callback: (username?: string, password?: string) => void
): void {
  // Proxy challenges use handleElectronProxyLogin; utility processes may have no guest.
  const origin = browserPagePromptOrigin(details.url)
  if (authInfo.isProxy || !guest || guest.isDestroyed() || !origin) {
    return
  }
  // Cross-origin subresources must not trigger password prompts.
  if (!details.isRequestForNavigation && origin !== browserPagePromptOrigin(guest.getURL())) {
    return
  }
  const programmed = programmedCredentialsByGuestId.get(guest.id)
  if (programmed) {
    // Latch on first navigation challenge when credentials were set on an empty/about:blank tab.
    if (programmed.origin === null && details.isRequestForNavigation) {
      programmed.origin = origin
    }
    if (programmed.origin === origin && details.firstAuthAttempt) {
      event.preventDefault()
      callback(programmed.username, programmed.password)
      return
    }
  }
  const opening = openBrowserPagePrompt({
    kind: 'http-auth',
    requester: guest,
    target: browserManager.resolvePagePromptTarget(guest),
    details: () => ({ origin, retry: !details.firstAuthAttempt }),
    // Coalesce protected resources sharing one challenge.
    coalesceKey: `${origin} ${authInfo.scheme} ${authInfo.realm}`,
    parseAnswer: parseCredentials,
    settle: (credentials) => {
      if (credentials) {
        callback(credentials.username, credentials.password)
      } else {
        callback()
      }
    }
  })
  if (opening === 'prompting') {
    event.preventDefault()
  }
}
