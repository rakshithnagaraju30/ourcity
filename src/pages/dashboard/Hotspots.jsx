import { useCallback, useEffect, useMemo, useState } from 'react'
import { opsSupabase } from '../../lib/opsSupabase'
import { daysSince } from '../../lib/severity'
import HotspotMap from './HotspotMap'
import HotspotDrawer from './HotspotDrawer'
import { CausePill, Defined, ErrorLine } from './ui'

// Map of fixed hex cells on the left, ranked list on the right. Ranking:
// black spots first, then how often the cell came back after a clean-up —
// not how many reports it has. A busy cell that stays clean is not the problem.
const COLUMNS = 'cell_id, jurisdiction_id, ward_name, place, total_reports, recurrences, active_periods, first_report_at, last_report_at, worst_severity, open_count, dominant_category, is_black_spot, bins_loaded, nearest_bin_m, suggested_cause, suggestion_reason, cause, cause_is_set, cause_note, cause_set_at, center_lat, center_lng, shape, report_ids'

export default function Hotspots({ admin, settings, defs }) {
  const [cells, setCells] = useState(null)
  const [error, setError] = useState(false)
  const [onlyBlack, setOnlyBlack] = useState(false)
  const [selectedId, setSelectedId] = useState(null)

  useEffect(() => {
    opsSupabase
      .from('dashboard_hotspots')
      .select(COLUMNS)
      .order('is_black_spot', { ascending: false })
      .order('recurrences', { ascending: false })
      .order('total_reports', { ascending: false })
      .order('last_report_at', { ascending: false })
      .limit(1000)
      .then(({ data, error }) => {
        if (error) setError(true)
        else setCells(data)
      })
  }, [])

  const shown = useMemo(() => (cells ?? []).filter((c) => !onlyBlack || c.is_black_spot), [cells, onlyBlack])
  const selected = cells?.find((c) => c.cell_id === selectedId) ?? null
  const blackCount = cells?.filter((c) => c.is_black_spot).length ?? 0

  const onCauseSaved = useCallback((cellId, cause, note) => {
    setCells((prev) => prev.map((c) => (c.cell_id === cellId ? { ...c, cause, cause_note: note, cause_is_set: true } : c)))
  }, [])

  return (
    <div className="flex h-dvh">
      <div className="min-w-0 flex-1">
        <HotspotMap city={admin.city} cells={shown} selected={selected} onSelect={setSelectedId} />
      </div>
      <aside className="flex w-[480px] shrink-0 flex-col border-l border-neutral-200 bg-white">
        {selected ? (
          <HotspotDrawer key={selected.cell_id} cell={selected} defs={defs} onBack={() => setSelectedId(null)} onCauseSaved={onCauseSaved} />
        ) : (
          <>
            <div className="border-b border-neutral-200 p-5">
              <h1 className="text-base font-medium">Hotspots</h1>
              <p className="mt-1 text-sm text-neutral-500">
                Last {settings.hotspot_window_days} days, in fixed cells about {settings.hex_cell_across_m} m across.{' '}
                <Defined definition={defs.blackSpots}>{blackCount} black spots</Defined>
              </p>
              <label className="mt-3 inline-flex h-10 items-center gap-2 text-sm text-neutral-700">
                <input type="checkbox" checked={onlyBlack} onChange={(e) => setOnlyBlack(e.target.checked)} className="size-4 accent-neutral-900" />
                Black spots only
              </label>
            </div>
            {error && <div className="px-5"><ErrorLine>Couldn't load hotspots.</ErrorLine></div>}
            <div className="grid grid-cols-[1fr_auto_auto_auto] gap-x-4 border-b border-neutral-200 px-5 py-2 text-xs text-neutral-500">
              <span>Spot</span>
              <Defined definition={defs.total}>Reports</Defined>
              <Defined definition={defs.recurrences}>Came back</Defined>
              <Defined definition={defs.daysSince}>Last</Defined>
            </div>
            <ol className="flex-1 overflow-y-auto">
              {cells === null && !error && <li className="px-5 py-6 text-sm text-neutral-400">Loading…</li>}
              {cells && shown.length === 0 && (
                <li className="px-5 py-6 text-sm text-neutral-500">{onlyBlack ? 'No black spots in this area.' : 'No reports in this period.'}</li>
              )}
              {shown.map((c) => (
                <li key={c.cell_id} className="border-b border-neutral-100">
                  <button
                    type="button"
                    onClick={() => setSelectedId(c.cell_id)}
                    className="grid w-full grid-cols-[1fr_auto_auto_auto] items-center gap-x-4 px-5 py-3 text-left text-sm hover:bg-neutral-50"
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-neutral-900">{c.place || 'No landmark given'}</span>
                      <span className="mt-1 flex items-center gap-2 text-xs text-neutral-500">
                        <span className="truncate">{c.ward_name ?? 'Outside ward boundaries'}</span>
                        {c.is_black_spot && <span className="shrink-0 rounded-full border border-neutral-900 px-2 text-neutral-900">Black spot</span>}
                        <CausePill cause={c.cause} isSet={c.cause_is_set} />
                      </span>
                    </span>
                    <span className="w-14 text-right text-neutral-700">{c.total_reports}</span>
                    <span className="w-16 text-right font-medium text-neutral-900">{c.recurrences}</span>
                    <span className="w-10 text-right text-neutral-700">{daysSince(c.last_report_at)} d</span>
                  </button>
                </li>
              ))}
            </ol>
          </>
        )}
      </aside>
    </div>
  )
}
