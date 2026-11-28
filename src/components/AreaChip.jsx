import { useEffect, useState } from 'react'
import { ChevronRightIcon, PinIcon } from './icons'
import { wardCountInView } from '../hooks/useWards'
import { MAP_SPOT_TYPES } from '../lib/status'

// Open reports in the wards currently in view. Computed from the ward data
// already in memory on 'moveend' — never a query.
export default function AreaChip({ map, wards, spotFilter, className = '' }) {
  const [count, setCount] = useState(null)
  const type = MAP_SPOT_TYPES.find((item) => item.value === spotFilter)

  useEffect(() => {
    if (!map || !wards) return
    const update = () => {
      const b = map.getBounds()
      setCount(wardCountInView(wards, [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], spotFilter))
    }
    update()
    map.on('moveend', update)
    return () => map.off('moveend', update)
  }, [map, wards, spotFilter])

  if (!map || !wards || count == null) return null
  return (
    <div
      className={`flex h-12 items-center gap-2 rounded-full bg-white pr-3 pl-4 shadow-lg ${className}`}
      aria-live="polite"
    >
      <span className="flex size-7 items-center justify-center rounded-full bg-brand-light text-brand-blue">
        <PinIcon className="size-4" />
      </span>
      <span className="text-sm text-neutral-600">{type?.label ?? 'All spots'} in nearby wards</span>
      <span className={`text-base font-medium ${type?.text ?? 'text-neutral-800'}`}>{count.toLocaleString('en-IN')}</span>
      <ChevronRightIcon className="size-4 text-neutral-400" />
    </div>
  )
}
