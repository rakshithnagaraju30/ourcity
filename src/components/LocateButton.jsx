import { useEffect, useRef, useState } from 'react'
import * as maplibregl from 'maplibre-gl'
import { LocateIcon, Spinner } from './icons'
import { getMapPosition } from '../lib/geolocation'
import { cityForPoint, cityNames } from '../lib/region'

const MESSAGE_MS = 8000

// Centre on a fresh device position and mark it on the public map.
export default function LocateButton({ map, city, cities, onChooseCity }) {
  const [locating, setLocating] = useState(false)
  const [message, setMessage] = useState(null) // { tone, text }
  const markerRef = useRef(null)
  const timerRef = useRef(null)

  // Drop the dot if the map is replaced or the button unmounts.
  useEffect(
    () => () => {
      markerRef.current?.remove()
      markerRef.current = null
    },
    [map],
  )
  useEffect(() => () => clearTimeout(timerRef.current), [])

  function flash(tone, text) {
    setMessage({ tone, text })
    clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => setMessage(null), MESSAGE_MS)
  }

  async function locate() {
    if (!map || locating) return
    setLocating(true)
    setMessage(null)
    try {
      const { position: pos, message } = await getMapPosition()
      if (!pos) {
        flash('error', message)
        return
      }
      const here = cityForPoint(pos, cities)
      if (!here) {
        flash('neutral', `You are outside ${cityNames(cities)}`)
        return
      }
      if (!markerRef.current) {
        const el = document.createElement('div')
        el.className = 'size-4 rounded-full border-2 border-white bg-sky-500 ring-4 ring-sky-500/20'
        el.setAttribute('role', 'img')
        el.setAttribute('aria-label', 'Your location')
        markerRef.current = new maplibregl.Marker({ element: el })
      }
      const showMe = () => {
        markerRef.current.setLngLat([pos.lng, pos.lat]).addTo(map)
        map.jumpTo({ center: [pos.lng, pos.lat], zoom: Math.max(map.getZoom(), 15) })
      }
      if (here.slug !== city?.slug) {
        // In another city we cover: switch to it first. The switch re-frames
        // the map (one moveend), then we zoom in on the person.
        map.once('moveend', showMe)
        onChooseCity(here.slug)
      } else {
        showMe()
      }
    } catch {
      flash('error', "Couldn't show your location on the map")
    } finally {
      setLocating(false)
    }
  }

  return (
    <div className="relative">
      {message && (
        <p
          role="status"
          className={`absolute top-1/2 right-full mr-2 w-max max-w-[min(15rem,60vw)] -translate-y-1/2 rounded-xl bg-white px-3 py-2 text-sm shadow-sm ${
            message.tone === 'error' ? 'text-red-600' : 'text-neutral-500'
          }`}
        >
          {message.text}
        </p>
      )}
      <button
        type="button"
        aria-label="Go to my current location"
        title="Go to my current location"
        onClick={locate}
        disabled={!map || locating}
        className="flex size-12 items-center justify-center rounded-xl border border-slate-200 bg-white text-brand-blue shadow-md hover:bg-brand-light focus-visible:outline-2 focus-visible:outline-brand-blue disabled:text-slate-400"
      >
        {locating ? <Spinner /> : <LocateIcon className="size-6" />}
      </button>
    </div>
  )
}
