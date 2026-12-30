// Keeping the data safe on the phone. Everything lives in this browser's storage,
// so two things matter: asking the browser not to clear it, and nudging people to
// keep a backup file somewhere else.

const DAY = 86_400_000
export const SNOOZE_DAYS = 14

// Dexie and IndexedDB name the errors you get when the browser won't store data
// (private browsing, a full phone, storage turned off).
// Top-level names are Dexie's own; the browser's names only count when Dexie
// wraps them (`inner`), since other web APIs use them for unrelated problems.
const DEXIE_ERRORS = ['OpenFailedError', 'DatabaseClosedError', 'MissingAPIError', 'QuotaExceededError']
const INNER_ERRORS = [...DEXIE_ERRORS, 'InvalidStateError', 'UnknownError', 'SecurityError', 'NotFoundError', 'VersionError']

export function isStorageError(error) {
  if (!error || typeof error !== 'object') return false
  return DEXIE_ERRORS.includes(error.name) || INNER_ERRORS.includes(error.inner?.name)
}

// When to show the "back up your data" card on Home.
//   lastBackup: ms timestamp of the last backup (or null)
//   firstSaved: ms timestamp of the oldest saved transaction (or null)
//   snoozedUntil: ms timestamp the card was hidden until (or null)
// Returns null (don't show) or { days, never } for the card's wording.
export function backupDue({ lastBackup = null, firstSaved = null, txnCount = 0, snoozedUntil = null, now = Date.now() } = {}) {
  if (txnCount < 10) return null
  // A time saved while the phone's clock was wrong (in the future) is ignored.
  if (snoozedUntil && now < snoozedUntil && snoozedUntil <= now + SNOOZE_DAYS * DAY) return null
  if (lastBackup && lastBackup > now) lastBackup = null
  if (!lastBackup) {
    // Give people a week with the app before the first nudge.
    if (firstSaved && now - firstSaved < 7 * DAY) return null
    return { never: true, days: null }
  }
  const days = Math.floor((now - lastBackup) / DAY)
  return days >= 30 ? { never: false, days } : null
}

export const snoozeUntil = (now = Date.now()) => now + SNOOZE_DAYS * DAY

// Asks the browser to keep this app's data even when the phone runs low on space.
// Safe to call more than once; never throws. Returns true when the data is kept.
export async function requestPersist(nav = globalThis.navigator) {
  try {
    if (!nav?.storage?.persist) return false
    if (await nav.storage.persisted?.()) return true
    return await nav.storage.persist()
  } catch {
    return false
  }
}
