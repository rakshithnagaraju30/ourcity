// Reports this device has confirmed ("I saw this too") or reported itself,
// so the button already reads "You saw this" without asking the server.
const KEY = 'our-city.seen'
const MAX = 500

function read() {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '[]')
  } catch {
    return []
  }
}

export function hasSeen(reportId) {
  return read().includes(reportId)
}

export function markSeen(reportId) {
  try {
    const ids = read().filter((id) => id !== reportId)
    ids.push(reportId)
    localStorage.setItem(KEY, JSON.stringify(ids.slice(-MAX)))
  } catch {
    // storage blocked: the database still refuses a second confirmation
  }
}
