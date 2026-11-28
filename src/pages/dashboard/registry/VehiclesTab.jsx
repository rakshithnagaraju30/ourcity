import { useCallback, useEffect, useMemo, useState } from 'react'
import { opsSupabase } from '../../../lib/opsSupabase'
import { SHIFTS, VEHICLE_CLASSES, formatPlate, vehicleClassLabel } from '../../../lib/vehicleClasses'
import { registryDefinitions } from '../definitions'
import { fmtDate } from '../format'
import { Defined, ErrorLine, selectClass } from '../ui'
import CsvImport from './CsvImport'

// Every registered vehicle, class next to every plate. A red dot marks a
// plate that does not match the Indian format (a warning, not a rejection);
// a grey chip marks a vehicle with no GPS device fitted.

const shiftLabel = (v) => SHIFTS.find((s) => s.value === v)?.label ?? v

export default function VehiclesTab({ settings }) {
  const defs = registryDefinitions(settings.registry)
  const [vehicles, setVehicles] = useState(null)
  const [perf, setPerf] = useState({})
  const [wardName, setWardName] = useState({})
  const [error, setError] = useState(false)
  const [cls, setCls] = useState('all')
  const [contractor, setContractor] = useState('all')
  const [idleOnly, setIdleOnly] = useState(false)
  const [importing, setImporting] = useState(false)

  const load = useCallback(async () => {
    const [v, p, w] = await Promise.all([
      opsSupabase
        .from('vehicles')
        .select('id, registration_number, vehicle_class, plate_format_ok, gps_device_id, is_active, commissioned_on, contractor_id, contractors(name), vehicle_areas(jurisdiction_id, shift)')
        .order('registration_number'),
      opsSupabase.from('dashboard_vehicle_performance').select('vehicle_id, last_active_at, is_ghost, activity_count'),
      opsSupabase.from('dashboard_ward_metrics').select('jurisdiction_id, name'),
    ])
    if (v.error || p.error || w.error) {
      setError(true)
      return
    }
    setError(false)
    setVehicles(v.data)
    setPerf(Object.fromEntries(p.data.map((x) => [x.vehicle_id, x])))
    setWardName(Object.fromEntries(w.data.map((x) => [x.jurisdiction_id, x.name])))
  }, [])

  useEffect(() => {
    Promise.resolve().then(load)
  }, [load])

  const contractors = useMemo(
    () => [...new Map((vehicles ?? []).filter((v) => v.contractor_id).map((v) => [v.contractor_id, v.contractors?.name ?? `#${v.contractor_id}`])).entries()].sort((a, b) => a[1].localeCompare(b[1])),
    [vehicles],
  )
  const shown = (vehicles ?? []).filter(
    (v) =>
      (cls === 'all' || v.vehicle_class === cls) &&
      (contractor === 'all' || (contractor === 'none' ? !v.contractor_id : String(v.contractor_id) === contractor)) &&
      (!idleOnly || (v.is_active && perf[v.id]?.is_ghost)),
  )
  const badPlates = (vehicles ?? []).filter((v) => !v.plate_format_ok).length

  const th = 'px-4 py-3 font-medium'
  return (
    <section>
      <div className="flex flex-wrap items-center gap-3">
        <select aria-label="Vehicle class" value={cls} onChange={(e) => setCls(e.target.value)} className={selectClass}>
          <option value="all">All classes</option>
          {VEHICLE_CLASSES.map((c) => (
            <option key={c.value} value={c.value}>{c.label}</option>
          ))}
        </select>
        <select aria-label="Contractor" value={contractor} onChange={(e) => setContractor(e.target.value)} className={`${selectClass} max-w-64`}>
          <option value="all">All contractors</option>
          <option value="none">No contractor</option>
          {contractors.map(([id, name]) => (
            <option key={id} value={String(id)}>{name}</option>
          ))}
        </select>
        <label className="inline-flex h-10 items-center gap-2 text-sm text-neutral-700">
          <input type="checkbox" checked={idleOnly} onChange={(e) => setIdleOnly(e.target.checked)} className="size-4 accent-neutral-900" />
          <Defined definition={defs.ghost}>No activity in {settings.registry.performance_period_days} days</Defined>
        </label>
        <p className="text-sm text-neutral-500">{shown.length} vehicles</p>
        <button type="button" onClick={() => setImporting(true)} className="ml-auto h-10 rounded-full bg-neutral-900 px-4 text-sm font-medium text-white">
          Import CSV
        </button>
      </div>
      {badPlates > 0 && (
        <p className="mt-3 inline-flex items-center gap-2 text-xs text-neutral-500">
          <span className="size-2 rounded-full bg-red-500" aria-hidden="true" />
          {badPlates} plate{badPlates === 1 ? '' : 's'} not in the Indian format — check against the RC before paying for {badPlates === 1 ? 'it' : 'them'}.
        </p>
      )}
      {error && <ErrorLine>Couldn't load vehicles.</ErrorLine>}

      <div className="mt-3 overflow-x-auto rounded-xl border border-neutral-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-neutral-200 text-xs text-neutral-500">
            <tr>
              <th scope="col" className={th}>Registration</th>
              <th scope="col" className={th}>Class</th>
              <th scope="col" className={th}>Contractor</th>
              <th scope="col" className={th}>Assigned wards</th>
              <th scope="col" className={th}>Shift</th>
              <th scope="col" className={th}>GPS</th>
              <th scope="col" className={th}><Defined definition={defs.lastActive}>Last active</Defined></th>
            </tr>
          </thead>
          <tbody>
            {vehicles === null && !error && (
              <tr>
                <td colSpan={7} className="px-4 py-6 text-neutral-400">Loading…</td>
              </tr>
            )}
            {vehicles?.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-6 text-neutral-500">No vehicles yet. Import the fleet list as a CSV.</td>
              </tr>
            )}
            {shown.map((v) => {
              const p = perf[v.id]
              const wards = [...new Set((v.vehicle_areas ?? []).map((a) => wardName[a.jurisdiction_id] ?? a.jurisdiction_id))]
              const shifts = [...new Set((v.vehicle_areas ?? []).map((a) => a.shift))]
              return (
                <tr key={v.id} className="border-b border-neutral-100 last:border-0">
                  <td className="px-4 py-2.5 whitespace-nowrap">
                    <span className="inline-flex items-center gap-2 font-mono text-neutral-900">
                      {!v.plate_format_ok && (
                        <span className="size-2 rounded-full bg-red-500" role="img" aria-label="Plate not in the Indian format" title="Plate not in the Indian format" />
                      )}
                      {formatPlate(v.registration_number)}
                    </span>
                    {!v.is_active && <span className="ml-2 text-xs text-neutral-400">inactive</span>}
                  </td>
                  <td className="px-4 py-2.5 font-medium text-neutral-900">{vehicleClassLabel(v.vehicle_class)}</td>
                  <td className="px-4 py-2.5 text-neutral-700">{v.contractors?.name ?? '—'}</td>
                  <td className="max-w-xs px-4 py-2.5 text-neutral-700">
                    <span className="line-clamp-2">{wards.length ? wards.join(', ') : '—'}</span>
                  </td>
                  <td className="px-4 py-2.5 text-neutral-700">{shifts.length ? shifts.map(shiftLabel).join(', ') : '—'}</td>
                  <td className="px-4 py-2.5">
                    {v.gps_device_id ? (
                      <span className="text-neutral-700">Yes</span>
                    ) : (
                      <span className="inline-flex h-6 items-center rounded-full bg-neutral-100 px-2.5 text-xs font-medium text-neutral-500">No GPS</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 whitespace-nowrap text-neutral-700">
                    {!p ? (
                      <span className="text-neutral-400">Not computed yet</span>
                    ) : p.last_active_at ? (
                      fmtDate(p.last_active_at)
                    ) : (
                      <span className="font-medium text-neutral-900">Never</span>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {importing && (
        <CsvImport
          onClose={() => setImporting(false)}
          onImported={() => {
            load()
          }}
        />
      )}
    </section>
  )
}
