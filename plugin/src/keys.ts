// The shortcut names the hints show, per platform. The manifest binds Cmd and Ctrl on every
// platform (Orca's keybindings have no platform field), but a hint names one key: Cmd on macOS,
// Ctrl elsewhere.

export type KeyPlatform = 'mac' | 'other'

/** What each shortcut is called on this machine. */
export type KeyHints = {
  /** The `next-key` command. */
  readonly next: string
  /** The `toggle-auto-key` command. */
  readonly toggleAuto: string
}

/** `process.platform` to the two hint styles: only `darwin` is a Mac. */
export const keyPlatform = (platform: string): KeyPlatform => (platform === 'darwin' ? 'mac' : 'other')

const HINTS: Readonly<Record<KeyPlatform, KeyHints>> = {
  mac: { next: 'Cmd+Shift+U', toggleAuto: 'Cmd+Shift+Alt+U' },
  other: { next: 'Ctrl+Shift+U', toggleAuto: 'Ctrl+Shift+Alt+U' }
}

export const keyHints = (platform: KeyPlatform): KeyHints => HINTS[platform]

/** "Jump to next (Cmd+Shift+U)", or the bare label when the keys are off (`hints` null). */
export const withKey = (label: string, key: string | null | undefined): string => (key ? `${label} (${key})` : label)
