/** Whether this is an Apple device, where shortcuts use ⌘ instead of Ctrl. */
export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

/** The platform's name for the Ctrl/Cmd modifier, for shortcut hints ("⌘K" / "Ctrl+K"). */
export const MOD = isMac ? '⌘' : 'Ctrl+'
