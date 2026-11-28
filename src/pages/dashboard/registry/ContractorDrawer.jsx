import { useEffect, useMemo, useRef, useState } from 'react'
import * as maplibregl from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { opsSupabase } from '../../../lib/opsSupabase'
import { STYLE_URL, addCartoKey } from '../../../lib/basemap'
import { cityExtent } from '../../../lib/region'
import { XIcon } from '../../../components/icons'
import { fmtHours, fmtPct } from '../format'
import { Defined } from '../ui'

// One contractor: their wards on a small map, their 30-day numbers, and the
// contract details (editable). Ward shapes come from the static boundary file
// the public map already uses; the database never sends geometry here.

function WardMap({ city, wardCodes }) {
  const boxRef = useRef(null)
  useEffect(() => {
    const extent = cityExtent(city)
    const map = new maplibregl.Map({
      container: boxRef.current,
      style: STYLE_URL,
      transformRequest: addCartoKey,
      ...(extent ? { bounds: extent, fitBoundsOptions: { padding: 16 } } : { center: [city.center_lng, city.center_lat], zoom: 10 }),
      attributionControl: { compact: true },
    })
    let cancelled = false
    map.on('load', async () => {
      const res = await fetch(`${import.meta.env.BASE_URL}boundaries/${encodeURIComponent(city.slug)}.json`).catch(() => null)
      const all = res?.ok ? await res.json() : null
      if (cancelled || !all) return
      const codes = new Set(wardCodes)
      const features = all.features.filter((f) => codes.has(String(f.properties?.code)))
      map.addSource('wards', { type: 'geojson', data: { type: 'FeatureCollection', features } })
      map.addLayer({ id: 'wards-fill', type: 'fill', source: 'wards', paint: { 'fill-color': '#338ced', 'fill-opacity': 0.35 } })
      map.addLayer({ id: 'wards-line', type: 'line', source: 'wards', paint: { 'line-color': '#1757ac', 'line-width': 1 } })
      if (features.length) {
        const b = new maplibregl.LngLatBounds()
        for (const f of features) {
          const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates
          for (const p of polys) for (const [x, y] of p[0]) b.extend([x, y])
        }
        map.fitBounds(b, { padding: 24, duration: 0 })
      }
    })
    return () => {
      cancelled = true
      map.remove()
    }
  }, [city, wardCodes])
  return <div ref={boxRef} className="h-56 w-full overflow-hidden rounded-xl border border-neutral-200" aria-label="Map of this contractor's wards" role="img" />
}

const input = 'h-10 rounded-xl border border-neutral-200 px-3 text-sm text-neutral-900'

export default function ContractorDrawer({ admin, contractor, perf, defs, onClose, onSaved }) {
  const [areas, setAreas] = useState(null) // [{ level, code, name, ward_codes }]
  const [form, setForm] = useState(() => ({
    name: contractor?.name ?? '',
    contract_ref: contractor?.contract_ref ?? '',
    contact_person: contractor?.contact_person ?? '',
    phone: contractor?.phone ?? '',
    contract_start: contractor?.contract_start ?? '',
    contract_end: contractor?.contract_end ?? '',
    is_active: contractor?.is_active ?? true,
    codes: '',
  }))
  const [savedId, setSavedId] = useState(contractor?.id ?? null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    if (!contractor) {
      Promise.resolve().then(() => setAreas([]))
      return
    }
    opsSupabase.rpc('contractor_area_list', { p_contractor_id: contractor.id }).then(({ data }) => {
      setAreas(data ?? [])
      setForm((f) => ({ ...f, codes: (data ?? []).map((a) => a.code).join(', ') }))
    })
  }, [contractor])

  useEffect(() => {
    function onKey(e) {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }))

  async function save(e) {
    e.preventDefault()
    if (!form.name.trim()) return setError('Enter a name.')
    setBusy(true)
    setError(null)
    setMessage(null)
    const codes = form.codes.split(/[\s,;]+/).map((c) => c.trim()).filter(Boolean)
    const { data, error } = await opsSupabase.rpc('save_contractor', {
      p_id: savedId,
      p_name: form.name,
      p_contract_ref: form.contract_ref,
      p_contact_person: form.contact_person,
      p_phone: form.phone,
      p_contract_start: form.contract_start || null,
      p_contract_end: form.contract_end || null,
      p_is_active: form.is_active,
      p_area_codes: codes,
    })
    setBusy(false)
    if (error) {
      setError(error.code === '23505' ? 'A contractor with this name already exists.' : error.code === '23514' ? 'The contract end is before its start.' : "Couldn't save.")
      return
    }
    setSavedId(data.id)
    const fresh = await opsSupabase.rpc('contractor_area_list', { p_contractor_id: data.id })
    setAreas(fresh.data ?? [])
    setMessage(data.unknown_codes?.length ? `Saved. These codes matched no ward or zone: ${data.unknown_codes.join(', ')}` : 'Saved.')
    onSaved()
  }

  const wardCodes = useMemo(() => (areas ?? []).flatMap((a) => a.ward_codes ?? []), [areas])
  const stat = (label, def, value) => (
    <div>
      <dt className="text-xs text-neutral-500"><Defined definition={def}>{label}</Defined></dt>
      <dd className="text-xl font-medium text-neutral-900">{value ?? '—'}</dd>
    </div>
  )

  return (
    <>
      <button type="button" aria-label="Close" tabIndex={-1} onClick={onClose} className="fixed inset-0 z-30 bg-black/20" />
      <aside role="dialog" aria-label={contractor ? contractor.name : 'Add contractor'} className="fixed inset-y-0 right-0 z-30 flex w-[560px] max-w-full flex-col bg-white shadow-lg">
        <div className="flex items-center justify-between border-b border-neutral-200 px-5 py-3">
          <h2 className="truncate text-base font-medium">{contractor ? contractor.name : 'Add contractor'}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="flex size-10 items-center justify-center rounded-full hover:bg-neutral-100">
            <XIcon />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 pb-8">
          {contractor && (
            <>
              <div className="mt-4">{areas && <WardMap city={admin.city} wardCodes={wardCodes} />}</div>
              <p className="mt-2 text-xs text-neutral-400">
                {areas?.length ? `${wardCodes.length} wards from ${areas.map((a) => (a.level === 'zone' ? `zone ${a.code}` : a.code)).join(', ')}` : 'No wards yet.'}
              </p>
              <h3 className="mt-5 text-sm font-medium">Last {perf?.period_days ?? 30} days</h3>
              {perf ? (
                <dl className="mt-2 grid grid-cols-3 gap-4">
                  {stat('Ghost vehicles', defs.ghost, perf.ghost_vehicle_count)}
                  {stat('Active vehicles', defs.active, `${perf.active_vehicles} of ${perf.registered_vehicles}`)}
                  {stat("Van didn't come", defs.missed, perf.missed_collection_reports)}
                  {stat('Reports', defs.reports, perf.reports_in_area)}
                  {stat('Reopen rate', defs.reopen, fmtPct(perf.reopen_rate))}
                  {stat('SLA breaches', defs.sla, perf.sla_breach_count)}
                  {stat('Cleared', defs.reports, perf.cleared_count)}
                  {stat('Median hours', defs.reports, fmtHours(perf.median_hours_to_clear))}
                </dl>
              ) : (
                <p className="mt-2 text-sm text-neutral-500">Not computed yet — numbers refresh every 15 minutes.</p>
              )}
            </>
          )}

          <form onSubmit={save} className="mt-6 flex flex-col gap-3">
            <h3 className="text-sm font-medium">Contract</h3>
            <label className="flex flex-col gap-1 text-xs text-neutral-500">
              Name
              <input value={form.name} onChange={set('name')} maxLength={120} required className={input} />
            </label>
            <label className="flex flex-col gap-1 text-xs text-neutral-500">
              Contract or tender number
              <input value={form.contract_ref} onChange={set('contract_ref')} className={`${input} font-mono`} />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1 text-xs text-neutral-500">
                Contract start
                <input type="date" value={form.contract_start ?? ''} onChange={set('contract_start')} className={input} />
              </label>
              <label className="flex flex-col gap-1 text-xs text-neutral-500">
                Contract end
                <input type="date" value={form.contract_end ?? ''} onChange={set('contract_end')} className={input} />
              </label>
              <label className="flex flex-col gap-1 text-xs text-neutral-500">
                Contact person
                <input value={form.contact_person} onChange={set('contact_person')} className={input} />
              </label>
              <label className="flex flex-col gap-1 text-xs text-neutral-500">
                Phone
                <input value={form.phone} onChange={set('phone')} inputMode="tel" className={input} />
              </label>
            </div>
            <label className="flex flex-col gap-1 text-xs text-neutral-500">
              Wards (ward codes, or a zone code for the whole zone; separated by commas)
              <textarea value={form.codes} onChange={set('codes')} rows={3} className="rounded-xl border border-neutral-200 p-3 font-mono text-sm text-neutral-900" />
            </label>
            <label className="inline-flex h-10 items-center gap-2 text-sm text-neutral-700">
              <input type="checkbox" checked={form.is_active} onChange={set('is_active')} className="size-4 accent-neutral-900" />
              Contract active
            </label>
            <div className="flex items-center gap-3">
              <button type="submit" disabled={busy} className="h-10 rounded-full bg-neutral-900 px-5 text-sm font-medium text-white disabled:bg-neutral-200 disabled:text-neutral-400">
                {busy ? 'Saving…' : 'Save'}
              </button>
              {message && <p className="text-sm text-neutral-500">{message}</p>}
            </div>
            {error && <p className="text-sm text-red-600">{error}</p>}
          </form>
        </div>
      </aside>
    </>
  )
}
