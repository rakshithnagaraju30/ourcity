// One-shot position read. Resolves { lat, lng, accuracy } or rejects.
// Used for city detection and the locate button.
export function getPosition(options = {}) {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(new Error('Geolocation not supported'))
      return
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy }),
      reject,
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0, ...options },
    )
  })
}

// The map can use a recent, approximate fix when a fresh GPS fix fails.
export async function getMapPosition() {
  if (!window.isSecureContext) return { message: 'Open this page over HTTPS or localhost to use device location.' }
  if (!navigator.geolocation) return { message: 'This browser does not support device location.' }

  try {
    return { position: await getPosition({ timeout: 5000 }) }
  } catch (error) {
    const permission = await navigator.permissions?.query({ name: 'geolocation' }).catch(() => null)
    if (error?.code === 1 && permission?.state === 'denied') {
      return { message: 'Allow location for this site in your browser settings, then try again.' }
    }

    try {
      return { position: await getPosition({ enableHighAccuracy: false, timeout: 5000, maximumAge: 60000 }) }
    } catch (fallbackError) {
      if (fallbackError?.code === 1 && permission?.state === 'granted') {
        return { message: 'The browser has permission. Check that device location is on and your system allows this browser to use it.' }
      }
      if (fallbackError?.code === 1) {
        return { message: 'Check location permissions for this site and your device, then try again.' }
      }
      return { message: 'Couldn’t get a location fix. Check that device location is on, then try again.' }
    }
  }
}

// Best reading within a short window, for photo capture. A phone's first fix
// is often coarse (Wi-Fi or cell) and sharpens as GPS locks on, so we keep
// watching and take the most accurate reading, stopping early once it is
// good enough. Resolves { lat, lng, accuracy } or rejects if nothing arrived.
export function getBestPosition({ maxWaitMs = 8000, goodEnoughM = 20, onReading, signal } = {}) {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(new Error('Geolocation not supported'))
      return
    }
    let best = null
    let lastError = null
    let watchId = null

    const finish = () => {
      clearTimeout(timer)
      if (watchId !== null) navigator.geolocation.clearWatch(watchId)
      signal?.removeEventListener('abort', finish)
      if (signal?.aborted) {
        reject(signal.reason)
        return
      }
      if (best) resolve(best)
      else reject(lastError ?? new Error('No position'))
    }

    const timer = setTimeout(finish, maxWaitMs)
    if (signal?.aborted) return finish()
    signal?.addEventListener('abort', finish, { once: true })

    watchId = navigator.geolocation.watchPosition(
      ({ coords }) => {
        if (!best || coords.accuracy < best.accuracy) {
          best = { lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy }
          onReading?.(best)
        }
        if (best.accuracy <= goodEnoughM) finish()
      },
      (err) => {
        lastError = err
        // Permission denied will not change; stop waiting.
        if (err.code === err.PERMISSION_DENIED) finish()
      },
      { enableHighAccuracy: true, timeout: maxWaitMs, maximumAge: 0 },
    )
  })
}
