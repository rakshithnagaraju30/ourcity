import { useMemo } from 'react'

// Project the city's actual ward outlines into a common viewBox. Longitude
// degrees are narrower than latitude degrees at the city's latitude.
function projectWards(wards) {
  const west = Math.min(...wards.map((f) => f.bbox[0]))
  const south = Math.min(...wards.map((f) => f.bbox[1]))
  const east = Math.max(...wards.map((f) => f.bbox[2]))
  const north = Math.max(...wards.map((f) => f.bbox[3]))
  const xScale = Math.cos((north + south) * Math.PI / 360)
  const scale = 440 / Math.max((east - west) * xScale, north - south)
  const x = (lng) => 240 + (lng - (west + east) / 2) * scale * xScale
  const y = (lat) => 240 - (lat - (north + south) / 2) * scale
  return wards.map((ward) => {
    const polygons = ward.geometry.type === 'Polygon' ? [ward.geometry.coordinates] : ward.geometry.coordinates
    const path = polygons.flatMap((p) => p.map((ring) => ring.map(([lng, lat], i) =>
      `${i ? 'L' : 'M'}${x(lng).toFixed(1)} ${y(lat).toFixed(1)}`).join('') + 'Z')).join('')
    const [w, s, e, n] = ward.bbox
    return { code: ward.properties.code, name: ward.properties.name, path, x: x((w + e) / 2), y: y((s + n) / 2) }
  })
}

const reds = ['#fbd3d4', '#fba1a3', '#f97377', '#ed5159', '#cc3445', '#952334']

export default function WardRankMap({ wards, rows, selected, onSelect, metric }) {
  const shapes = useMemo(() => projectWards(wards), [wards])
  const byCode = new Map(rows.map((r) => [r.ward.properties.code, r]))
  const max = rows[0]?.count || 1
  return (
    <svg viewBox="0 0 480 480" role="img" aria-label={`Ward map shaded by ${metric}`} className="w-full rounded-2xl bg-slate-100">
      {shapes.map((s) => {
        const row = byCode.get(s.code)
        const shade = reds[Math.round(Math.sqrt((row?.count ?? 0) / max) * (reds.length - 1))]
        return <path key={s.code} d={s.path} fillRule="evenodd" fill={row?.count == null ? '#cbd5e1' : shade}
          stroke={selected === s.code ? '#172033' : 'white'} strokeWidth={selected === s.code ? 2 : 0.7}
          onClick={() => onSelect(s.code)} className="cursor-pointer hover:brightness-90"><title>{`${s.name} · ${row?.count ?? 'Unavailable'} ${metric}`}</title></path>
      })}
      {shapes.map((s) => {
        const row = byCode.get(s.code)
        if (!row?.rank || row.rank > 10 || !row.count) return null
        return <g key={s.code} transform={`translate(${s.x} ${s.y})`} onClick={() => onSelect(s.code)} className="cursor-pointer">
          <circle r="9" fill="white" stroke="#e2e8f0" /><text textAnchor="middle" dy=".35em" fontSize="10" fontWeight="700">{row.rank}</text>
        </g>
      })}
    </svg>
  )
}
