import { randomId } from './randomId'

const STORAGE_KEY = 'our-city.fingerprint'

// A random ID created on first visit and kept in localStorage. A random ID,
// not a hash of browser traits, so identical phones do not share one cap.
function loadFingerprint() {
  try {
    const existing = localStorage.getItem(STORAGE_KEY)
    if (existing) return existing
    const created = randomId()
    localStorage.setItem(STORAGE_KEY, created)
    return created
  } catch {
    // Storage blocked (e.g. some private modes): fall back to one ID per page load.
    return randomId()
  }
}

export const fingerprint = loadFingerprint()
