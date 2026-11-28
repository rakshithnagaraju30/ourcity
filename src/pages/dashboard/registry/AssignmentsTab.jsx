import { useCallback, useEffect, useMemo, useState } from 'react'
import { opsSupabase } from '../../../lib/opsSupabase'
import { SHIFTS, formatPlate, vehicleClassLabel } from '../../../lib/vehicleClasses'
import { ErrorLine, selectClass } from '../ui'

// One day, one row per vehicle and shift, a dropdown for who drives it.
// A worker assigned to a vehicle works that vehicle's wards that day; with
// no assignment they fall back to their standing wards, so a day nobody
// filled this in still works. "Copy yesterday" because it rarely changes.

function indiaDay(offset = 0, from = null) {
  const base = from ? new Date(`${from}T12:00:00+05:30`) : new Date()
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(base.getTime() + offset * 86400000))
}
const shiftLabel = (v) => SHIFTS.find((s) => s.value === v)?.label ?? v

export default function AssignmentsTab() {
  const [day, setDay] = useState(() => indiaDay())
  const [vehicles, setVehicles] = useState(null)
  const [workers, setWorkers] = useState([])
  const [assignments, setAssignments] = useState([])
  const [error, setError] = useState(null)
  const [message, setMessage] = useState(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    Promise.all([
      opsSupabase.from('vehicles').select('id, registration_number, vehicle_class, is_active, vehicle_areas(shift)').eq('is_active', true).order('registration_number'),
      opsSupabase.rpc('assignable_workers'),
    ]).then(([v, w]) => {
      if (v.error || w.error) {
        setError("Couldn't load vehicles.")
        return
      }
      setVehicles(v.data)
      setWorkers(w.data)
    })
  }, [])

  const loadDay = useCallback(async (d) => {
    const { data, error } = await opsSupabase.from('vehicle_assignments').select('id, vehicle_id, worker_id, shift').eq('assigned_date', d)
    if (error) setError("Couldn't load assignments.")
    else setAssignments(data)
  }, [])

  useEffect(() => {
    Promise.resolve().then(() => loadDay(day))
  }, [day, loadDay])

  // A vehicle appears once per shift it has wards for (morning if none).
  const rows = useMemo(
    () =>
      (vehicles ?? []).flatMap((v) => {
        const shifts = [...new Set((v.vehicle_areas ?? []).map((a) => a.shift))]
        return (shifts.length ? SHIFTS.map((s) => s.value).filter((s) => shifts.includes(s)) : ['morning']).map((shift) => ({ v, shift }))
      }),
    [vehicles],
  )
  const byKey = useMemo(() => Object.fromEntries(assignments.map((a) => [`${a.vehicle_id}:${a.shift}`, a])), [assignments])
  const busyWorkers = useMemo(() => {
    const m = {}
    for (const a of assignments) (m[`${a.worker_id}:${a.shift}`] ??= []).push(a.vehicle_id)
    return m
  }, [assignments])

  async function assign(v, shift, workerId) {
    setError(null)
    setMessage(null)
    const existing = byKey[`${v.id}:${shift}`]
    let res
    if (!workerId) res = existing ? await opsSupabase.from('vehicle_assignments').delete().eq('id', existing.id) : { error: null }
    else if (existing) res = await opsSupabase.from('vehicle_assignments').update({ worker_id: workerId }).eq('id', existing.id)
    else res = await opsSupabase.from('vehicle_assignments').insert({ vehicle_id: v.id, worker_id: workerId, assigned_date: day, shift })
    if (res.error) setError("Couldn't save that assignment.")
    loadDay(day)
  }

  async function copyYesterday() {
    setBusy(true)
    setError(null)
    const from = indiaDay(-1, day)
    const { data, error } = await opsSupabase.rpc('copy_assignments', { p_from: from, p_to: day })
    setBusy(false)
    if (error) {
      setError("Couldn't copy.")
      return
    }
    setMessage(data ? `Copied ${data} assignment${data === 1 ? '' : 's'} from ${from}. Rows already set were kept.` : `Nothing to copy from ${from}.`)
    loadDay(day)
  }

  const filled = rows.filter((r) => byKey[`${r.v.id}:${r.shift}`]).length

  return (
    <section>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm text-neutral-500">
          Day
          <input type="date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} className={selectClass} />
        </label>
        <button
          type="button"
          onClick={copyYesterday}
          disabled={busy}
          className="h-10 rounded-full border border-neutral-200 bg-white px-4 text-sm font-medium text-neutral-900 disabled:cursor-not-allowed disabled:bg-neutral-200 disabled:text-neutral-400"
        >
          Copy yesterday
        </button>
        <p className="text-sm text-neutral-500">
          {filled} of {rows.length} assigned
        </p>
      </div>
      {message && <p className="mt-3 text-sm text-neutral-700">{message}</p>}
      {error && <ErrorLine>{error}</ErrorLine>}

      <div className="mt-3 overflow-x-auto rounded-xl border border-neutral-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-neutral-200 text-xs text-neutral-500">
            <tr>
              <th scope="col" className="px-4 py-3 font-medium">Vehicle</th>
              <th scope="col" className="px-4 py-3 font-medium">Class</th>
              <th scope="col" className="px-4 py-3 font-medium">Shift</th>
              <th scope="col" className="px-4 py-3 font-medium">Driver / crew</th>
            </tr>
          </thead>
          <tbody>
            {vehicles === null && !error && (
              <tr>
                <td colSpan={4} className="px-4 py-6 text-neutral-400">Loading…</td>
              </tr>
            )}
            {vehicles?.length === 0 && (
              <tr>
                <td colSpan={4} className="px-4 py-6 text-neutral-500">No active vehicles in your area.</td>
              </tr>
            )}
            {rows.map(({ v, shift }) => {
              const current = byKey[`${v.id}:${shift}`]
              const clash = current && (busyWorkers[`${current.worker_id}:${shift}`]?.length ?? 0) > 1
              return (
                <tr key={`${v.id}:${shift}`} className="border-b border-neutral-100 last:border-0">
                  <td className="px-4 py-2.5 font-mono whitespace-nowrap text-neutral-900">{formatPlate(v.registration_number)}</td>
                  <td className="px-4 py-2.5 font-medium text-neutral-900">{vehicleClassLabel(v.vehicle_class)}</td>
                  <td className="px-4 py-2.5 text-neutral-700">{shiftLabel(shift)}</td>
                  <td className="px-4 py-2.5">
                    <select
                      aria-label={`Who drives ${formatPlate(v.registration_number)}, ${shiftLabel(shift)}`}
                      value={current?.worker_id ?? ''}
                      onChange={(e) => assign(v, shift, e.target.value)}
                      className={`${selectClass} max-w-72`}
                    >
                      <option value="">— Not assigned —</option>
                      {workers.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name} · {w.office_name}
                        </option>
                      ))}
                    </select>
                    {clash && <span className="ml-2 text-xs text-neutral-500">also on another vehicle this shift</span>}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}
