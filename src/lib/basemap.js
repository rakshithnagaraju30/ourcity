import { setWorkerUrl } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'

// MapLibre v6 finds its worker relative to its own file, which breaks once
// Vite bundles it ("Worker failed to load"). Point it at the worker explicitly.
setWorkerUrl(workerUrl)

const CARTO_KEY = import.meta.env.VITE_CARTO_API_KEY

export const STYLE_URL = `https://basemaps.cartocdn.com/gl/positron-gl-style/style.json?key=${encodeURIComponent(CARTO_KEY ?? '')}`

// Make sure every CARTO request (tiles, sprites, glyphs) carries the key.
export function addCartoKey(url) {
  if (!CARTO_KEY || !url.includes('cartocdn.com')) return { url }
  const u = new URL(url)
  if (!u.searchParams.has('key')) u.searchParams.set('key', CARTO_KEY)
  return { url: u.toString() }
}
