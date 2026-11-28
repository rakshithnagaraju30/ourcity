import { useEffect, useState } from 'react'
import LocateButton from './LocateButton'

export default function MapControls({ map, city, cities, onChooseCity }) {
  const [zoom, setZoom] = useState(null)
  useEffect(() => {
    if (!map) return
    const update = () => setZoom(map.getZoom())
    update()
    map.on('zoomend', update)
    return () => map.off('zoomend', update)
  }, [map])

  const button = 'flex size-12 items-center justify-center bg-white text-brand-deep hover:bg-brand-light focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-brand-blue disabled:text-slate-300'
  return (
    <div role="group" aria-label="Map controls" className="absolute right-4 bottom-[calc(6.5rem+env(safe-area-inset-bottom))] flex flex-col gap-2">
      <LocateButton map={map} city={city} cities={cities} onChooseCity={onChooseCity} />
      <div className="w-12 overflow-hidden rounded-xl border border-slate-200 shadow-md">
        <button type="button" aria-label="Zoom in" title="Zoom in" disabled={!map || zoom >= map.getMaxZoom()} onClick={() => map.zoomIn()} className={button}>
          <svg aria-hidden="true" viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round"><path d="M6 12h12M12 6v12" /></svg>
        </button>
        <button type="button" aria-label="Zoom out" title="Zoom out" disabled={!map || zoom <= map.getMinZoom()} onClick={() => map.zoomOut()} className={button + ' border-t border-slate-200'}>
          <svg aria-hidden="true" viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round"><path d="M6 12h12" /></svg>
        </button>
      </div>
    </div>
  )
}
