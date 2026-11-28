import { useEffect, useRef } from 'react'

const WIDTH = 540
const HEIGHT = 210

function drawOutline(canvas, boundary, inverse) {
  const context = canvas.getContext('2d')
  if (!context) return
  const rings = boundary.features.flatMap(({ geometry }) =>
    geometry.type === 'Polygon' ? geometry.coordinates : geometry.coordinates.flat())
  const points = rings.flat()
  if (!points.length) return
  const lng = points.map(([x]) => x)
  const lat = points.map(([, y]) => y)
  const west = Math.min(...lng)
  const east = Math.max(...lng)
  const south = Math.min(...lat)
  const north = Math.max(...lat)
  const aspect = Math.cos((north + south) * Math.PI / 360)
  const scale = Math.min((WIDTH - 72) / ((east - west) * aspect), (HEIGHT - 38) / (north - south))
  const x = (value) => WIDTH / 2 + (value - (west + east) / 2) * scale * aspect
  const y = (value) => HEIGHT / 2 - (value - (south + north) / 2) * scale

  context.clearRect(0, 0, WIDTH, HEIGHT)
  context.beginPath()
  for (const ring of rings) {
    const [[firstLng, firstLat], ...rest] = ring
    context.moveTo(x(firstLng), y(firstLat))
    rest.forEach(([lng, lat]) => context.lineTo(x(lng), y(lat)))
    context.closePath()
  }
  context.fillStyle = inverse ? 'rgba(150, 219, 177, .18)' : '#cfe4f7'
  context.strokeStyle = inverse ? '#a4e5b7' : '#3976ae'
  context.lineWidth = 1.4
  context.fill('evenodd')
  context.stroke()
}

export default function CityOutline({ slug, inverse = false }) {
  const canvas = useRef(null)
  useEffect(() => {
    const element = canvas.current
    const controller = new AbortController()
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      observer.disconnect()
      fetch(`${import.meta.env.BASE_URL}boundaries/${encodeURIComponent(slug)}-outline.json`, { signal: controller.signal })
        .then((res) => res.ok ? res.json() : null)
        .then((boundary) => { if (boundary && !controller.signal.aborted) drawOutline(element, boundary, inverse) })
        .catch(() => {})
    }, { rootMargin: '240px' })
    observer.observe(element)
    return () => {
      observer.disconnect()
      controller.abort()
    }
  }, [slug, inverse])
  return <canvas aria-hidden="true" width={WIDTH} height={HEIGHT} ref={canvas} className="oc-city-outline" />
}
