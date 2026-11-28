import { useCallback, useEffect, useMemo, useState } from 'react'
import { opsSupabase } from '../../../lib/opsSupabase'
import { registryDefinitions } from '../definitions'
import { fmtPct } from '../format'
import { Defined, ErrorLine } from '../ui'
import ContractorDrawer from './ContractorDrawer'

// Contractors, worst first by ghost vehicles: a vehicle billed but never
// active is the most direct sign of a registry that doesn't match the street.

export default function ContractorsTab({ admin, settings }) {
  const defs = registryDefinitions(settings.registry)
  const [rows, setRows] = useState(null)
  const [perf, setPerf] = useState({})
  const [error, setError] = useState(false)
  const [open, setOpen] = useState(null) // contractor row, or 'new'

  const load = useCallback(async () => {
    const [c, p] = await Promise.all([
      opsSupabase.from('contractors').select('id, name, contract_ref, contact_person, phone, contract_start, contract_end, is_active').order('name'),
      opsSupabase.from('dashboard_contractor_performance').select('*'),
    ])
    if (c.error || p.error) {
      setError(true)
      return
    }
    setError(false)
    setRows(c.data)
    setPerf(Object.fromEntries(p.data.map((x) => [x.contractor_id, x])))
  }, [])

  useEffect(() => {
    Promise.resolve().then(load)
  }, [load])

  const shown = useMemo(
    () =>
      (rows ?? [])
        .map((c) => ({ ...c, p: perf[c.id] ?? null }))
        .sort((a, b) => (b.p?.ghost_vehicle_count ?? -1) - (a.p?.ghost_vehicle_count ?? -1) || a.name.localeCompare(b.name)),
    [rows, perf],
  )

  const th = 'px-4 py-3 font-medium'
  return (
    <section>
      <div className="flex items-center gap-3">
        <p className="text-sm text-neutral-500">
          {shown.length} contractors · last {settings.registry.performance_period_days} days · numbers refresh every {settings.registry.refresh_minutes} minutes
        </p>
        <button type="button" onClick={() => setOpen('new')} className="ml-auto h-10 rounded-full bg-neutral-900 px-4 text-sm font-medium text-white">
          Add contractor
        </button>
      </div>
      {error && <ErrorLine>Couldn't load contractors.</ErrorLine>}

      <div className="mt-3 overflow-x-auto rounded-xl border border-neutral-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-neutral-200 text-xs text-neutral-500">
            <tr>
              <th scope="col" className={th}>Contractor</th>
              <th scope="col" className={th}>Contract ref</th>
              <th scope="col" className={`${th} text-right`}><Defined definition={defs.wards}>Wards</Defined></th>
              <th scope="col" className={`${th} text-right`}><Defined definition={defs.vehicles}>Vehicles</Defined></th>
              <th scope="col" className={`${th} text-right`}><Defined definition={defs.active}>Active</Defined></th>
              <th scope="col" className={`${th} text-right`}><Defined definition={defs.ghost}>Ghost vehicles</Defined></th>
              <th scope="col" className={`${th} text-right`}><Defined definition={defs.reopen}>Reopen rate</Defined></th>
              <th scope="col" className={`${th} text-right`}><Defined definition={defs.missed}>Van didn't come</Defined></th>
            </tr>
          </thead>
          <tbody>
            {rows === null && !error && (
              <tr>
                <td colSpan={8} className="px-4 py-6 text-neutral-400">Loading…</td>
              </tr>
            )}
            {rows?.length === 0 && (
              <tr>
                <td colSpan={8} className="px-4 py-6 text-neutral-500">No contractors yet. Add one, or import vehicles with a contractor column.</td>
              </tr>
            )}
            {shown.map((c) => (
              <tr key={c.id} className="border-b border-neutral-100 last:border-0">
                <td className="px-4 py-2.5">
                  <button type="button" onClick={() => setOpen(c)} className="text-left font-medium text-neutral-900 hover:underline">
                    {c.name}
                  </button>
                  {!c.is_active && <span className="ml-2 text-xs text-neutral-400">inactive</span>}
                </td>
                <td className="px-4 py-2.5 font-mono text-xs text-neutral-700">{c.contract_ref || '—'}</td>
                <td className="px-4 py-2.5 text-right text-neutral-900">{c.p?.wards_covered ?? '—'}</td>
                <td className="px-4 py-2.5 text-right text-neutral-900">{c.p?.registered_vehicles ?? '—'}</td>
                <td className="px-4 py-2.5 text-right text-neutral-900">{c.p?.active_vehicles ?? '—'}</td>
                <td className="px-4 py-2.5 text-right font-medium text-neutral-900">{c.p?.ghost_vehicle_count ?? '—'}</td>
                <td className="px-4 py-2.5 text-right text-neutral-900">{c.p ? fmtPct(c.p.reopen_rate) : '—'}</td>
                <td className="px-4 py-2.5 text-right text-neutral-900">{c.p?.missed_collection_reports ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows && rows.some((c) => !perf[c.id]) && (
        <p className="mt-2 text-xs text-neutral-400">"—": added since the last refresh; its numbers appear within {settings.registry.refresh_minutes} minutes.</p>
      )}

      {open && (
        <ContractorDrawer
          key={open === 'new' ? 'new' : open.id}
          admin={admin}
          contractor={open === 'new' ? null : open}
          perf={open === 'new' ? null : perf[open.id]}
          defs={defs}
          onClose={() => setOpen(null)}
          onSaved={() => load()}
        />
      )}
    </section>
  )
}
