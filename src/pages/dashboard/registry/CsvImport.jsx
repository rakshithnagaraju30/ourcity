import { useEffect, useState } from 'react'
import { opsSupabase } from '../../../lib/opsSupabase'
import { csvRecords } from '../../../lib/csv'
import { VEHICLE_CLASSES, formatPlate } from '../../../lib/vehicleClasses'
import { XIcon } from '../../../components/icons'

// Bulk vehicle import. Nothing is written until the preview has been seen:
// the database runs the same checks twice, first as a dry run (what would be
// created, updated, rejected — and why), then for real on confirm.
// Rejected rows are skipped; the rest go in.

const COLUMNS = ['registration_number', 'vehicle_class', 'contractor', 'capacity_kg', 'fuel', 'gps_device_id', 'commissioned_on', 'wards', 'shift']
const TEMPLATE = `${COLUMNS.join(',')}\nDL 1G C 1234,compactor,Example Contractor Pvt Ltd,5000,cng,GPS-0001,2026-04-01,172;141,morning\n`
const ACTION = { create: 'Create', update: 'Update', reject: 'Reject' }

function templateHref() {
  return `data:text/csv;charset=utf-8,${encodeURIComponent(TEMPLATE)}`
}

export default function CsvImport({ onClose, onImported }) {
  const [file, setFile] = useState(null)
  const [records, setRecords] = useState(null)
  const [missing, setMissing] = useState([])
  const [preview, setPreview] = useState(null)
  const [done, setDone] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    function onKey(e) {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  async function pick(e) {
    const f = e.target.files?.[0]
    if (!f) return
    setFile(f)
    setPreview(null)
    setDone(null)
    setError(null)
    const { headers, records } = csvRecords(await f.text())
    const need = ['registration_number', 'vehicle_class'].filter((h) => !headers.includes(h))
    setMissing(need)
    setRecords(records)
    if (need.length || records.length === 0) return
    if (records.length > 2000) {
      setError('That file has more than 2,000 vehicles. Split it into smaller files.')
      return
    }
    setBusy(true)
    const { data, error } = await opsSupabase.rpc('import_vehicles', { p_rows: records.map(pickColumns), p_dry_run: true })
    setBusy(false)
    if (error) setError("Couldn't check the file.")
    else setPreview(data)
  }

  async function run() {
    setBusy(true)
    setError(null)
    const { data, error } = await opsSupabase.rpc('import_vehicles', { p_rows: records.map(pickColumns), p_dry_run: false })
    setBusy(false)
    if (error) {
      setError(error.code === '23505' ? 'Two rows ended up with the same plate. Nothing was imported.' : "Import failed. Nothing was imported.")
      return
    }
    setDone(data)
    onImported()
  }

  const shown = done ?? preview
  const counts = shown?.counts ?? {}
  const writable = (counts.create ?? 0) + (counts.update ?? 0)

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-6" role="dialog" aria-modal="true" aria-label="Import vehicles from CSV">
      <div className="flex max-h-full w-full max-w-4xl flex-col rounded-xl bg-white">
        <div className="flex items-center justify-between border-b border-neutral-200 px-5 py-3">
          <h2 className="text-base font-medium">Import vehicles from CSV</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="flex size-10 items-center justify-center rounded-full hover:bg-neutral-100">
            <XIcon />
          </button>
        </div>
        <div className="overflow-y-auto p-5">
          <p className="text-sm text-neutral-500">
            Columns: <span className="font-mono text-xs text-neutral-700">{COLUMNS.join(', ')}</span>. Only the first two are required. Classes:{' '}
            {VEHICLE_CLASSES.map((c) => c.value).join(', ')}. Wards: ward codes separated by semicolons. A plate already in the registry is updated, never duplicated.{' '}
            <a href={templateHref()} download="vehicles-template.csv" className="font-medium text-neutral-900 underline">
              Download a template
            </a>
          </p>
          <label className="mt-4 inline-flex h-10 cursor-pointer items-center rounded-full border border-neutral-200 bg-white px-4 text-sm font-medium text-neutral-900">
            {file ? `Choose another file (${file.name})` : 'Choose a CSV file'}
            <input type="file" accept=".csv,text/csv" onChange={pick} className="sr-only" />
          </label>
          {missing.length > 0 && <p className="mt-3 text-sm text-red-600">Missing column{missing.length > 1 ? 's' : ''}: {missing.join(', ')}</p>}
          {records && records.length === 0 && <p className="mt-3 text-sm text-red-600">The file has no rows.</p>}
          {busy && <p className="mt-3 text-sm text-neutral-500">Checking…</p>}
          {error && <p className="mt-3 text-sm text-red-600">{error}</p>}

          {shown && (
            <>
              <p className="mt-4 text-sm text-neutral-900">
                {done ? 'Imported: ' : 'Would be '}
                <span className="font-medium">{counts.create ?? 0} created</span>, <span className="font-medium">{counts.update ?? 0} updated</span>,{' '}
                <span className="font-medium">{counts.reject ?? 0} rejected</span>
                {!done && (counts.reject ?? 0) > 0 && ' (rejected rows are skipped)'}.
              </p>
              <div className="mt-3 max-h-96 overflow-y-auto rounded-xl border border-neutral-200">
                <table className="w-full text-left text-sm">
                  <thead className="sticky top-0 border-b border-neutral-200 bg-white text-xs text-neutral-500">
                    <tr>
                      <th scope="col" className="px-3 py-2 font-medium">Row</th>
                      <th scope="col" className="px-3 py-2 font-medium">Plate</th>
                      <th scope="col" className="px-3 py-2 font-medium">Class</th>
                      <th scope="col" className="px-3 py-2 font-medium">Action</th>
                      <th scope="col" className="px-3 py-2 font-medium">Why / check</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.rows.map((r) => (
                      <tr key={r.row} className="border-b border-neutral-100 align-top last:border-0">
                        <td className="px-3 py-2 text-neutral-500">{r.row + 1}</td>
                        <td className="px-3 py-2 font-mono text-neutral-900">{formatPlate(r.registration_number) || '—'}</td>
                        <td className="px-3 py-2 text-neutral-700">{r.vehicle_class ?? '—'}</td>
                        <td className={`px-3 py-2 font-medium ${r.action === 'reject' ? 'text-red-600' : 'text-neutral-900'}`}>{ACTION[r.action]}</td>
                        <td className="px-3 py-2 text-xs">
                          {r.reasons.map((m) => (
                            <p key={m} className="text-red-600">{m}</p>
                          ))}
                          {r.warnings.map((m) => (
                            <p key={m} className="text-neutral-500">{m}</p>
                          ))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
        <div className="flex justify-end gap-3 border-t border-neutral-200 px-5 py-3">
          <button type="button" onClick={onClose} className="h-10 rounded-full border border-neutral-200 bg-white px-5 text-sm font-medium text-neutral-900">
            {done ? 'Close' : 'Cancel'}
          </button>
          {!done && (
            <button
              type="button"
              onClick={run}
              disabled={busy || !preview || writable === 0}
              className="h-10 rounded-full bg-neutral-900 px-5 text-sm font-medium text-white disabled:cursor-not-allowed disabled:bg-neutral-200 disabled:text-neutral-400"
            >
              Import {writable} vehicle{writable === 1 ? '' : 's'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

function pickColumns(record) {
  return Object.fromEntries(COLUMNS.map((c) => [c, record[c] ?? '']))
}
