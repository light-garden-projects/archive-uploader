import { safeStorage } from 'electron'
import Store from 'electron-store'

// Settings saved on this computer, including publishing tokens. Tokens never
// leave the main process.
export const store = new Store()

// electron-store's bundled types don't surface get/set/delete here; this narrow
// wrapper keeps the publish-settings code type-clean without `as` casts.
export const settingsStore = store as unknown as {
  get: (key: string, defaultValue?: unknown) => unknown
  set: (key: string, value: unknown) => void
  delete: (key: string) => void
}

// Reads the deposit bearer token, decrypting it when OS encryption is available.
// The token never leaves the main process; the renderer only learns whether one
// is set.
export function getStoredPublishToken(): string {
  const encrypted = settingsStore.get('publish.bearerTokenEnc', null)
  if (typeof encrypted === 'string' && safeStorage.isEncryptionAvailable()) {
    try {
      return safeStorage.decryptString(Buffer.from(encrypted, 'base64'))
    } catch {
      return ''
    }
  }
  const plain = settingsStore.get('publish.bearerTokenPlain', null)
  return typeof plain === 'string' ? plain : ''
}

// Stores (or, for an empty token, clears) the deposit bearer token. Prefers OS
// encryption; falls back to plaintext only where encryption is unavailable.
export function setStoredPublishToken(token: string): void {
  if (!token) {
    settingsStore.delete('publish.bearerTokenEnc')
    settingsStore.delete('publish.bearerTokenPlain')
    return
  }
  if (safeStorage.isEncryptionAvailable()) {
    settingsStore.set(
      'publish.bearerTokenEnc',
      safeStorage.encryptString(token).toString('base64'),
    )
    settingsStore.delete('publish.bearerTokenPlain')
  } else {
    settingsStore.set('publish.bearerTokenPlain', token)
    settingsStore.delete('publish.bearerTokenEnc')
  }
}

// Reads the static-site deploy PAT, decrypting it when OS encryption is
// available. Kept separate from the deposit bearer token above.
export function getStoredStaticToken(): string {
  const encrypted = settingsStore.get('staticSite.tokenEnc', null)
  if (typeof encrypted === 'string' && safeStorage.isEncryptionAvailable()) {
    try {
      return safeStorage.decryptString(Buffer.from(encrypted, 'base64'))
    } catch {
      return ''
    }
  }
  const plain = settingsStore.get('staticSite.tokenPlain', null)
  return typeof plain === 'string' ? plain : ''
}

// Stores (or, for an empty token, clears) the static-site deploy PAT.
export function setStoredStaticToken(token: string): void {
  if (!token) {
    settingsStore.delete('staticSite.tokenEnc')
    settingsStore.delete('staticSite.tokenPlain')
    return
  }
  if (safeStorage.isEncryptionAvailable()) {
    settingsStore.set(
      'staticSite.tokenEnc',
      safeStorage.encryptString(token).toString('base64'),
    )
    settingsStore.delete('staticSite.tokenPlain')
  } else {
    settingsStore.set('staticSite.tokenPlain', token)
    settingsStore.delete('staticSite.tokenEnc')
  }
}
