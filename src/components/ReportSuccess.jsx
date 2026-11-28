import { useEffect, useState } from 'react'
import { CheckIcon } from './icons'
import { supabase } from '../lib/supabase'

const LEVEL_LABELS = {
  ward: 'Ward',
  assembly: 'Assembly constituency',
  parliament: 'Lok Sabha constituency',
  ulb: 'City corporation',
}

const ROLE_LABELS = {
  councillor: 'Councillor',
  mla: 'MLA',
  mp: 'MP',
  commissioner: 'Commissioner',
}

// Rows are one per (jurisdiction, official); group them by jurisdiction.
function groupByArea(rows) {
  const groups = []
  for (const row of rows) {
    let group = groups.find(
      (g) => g.level === row.jurisdiction_level && g.name === row.jurisdiction_name,
    )
    if (!group) {
      group = { level: row.jurisdiction_level, name: row.jurisdiction_name, officials: [] }
      groups.push(group)
    }
    if (row.official_name) {
      group.officials.push({ role: row.official_role, name: row.official_name, party: row.official_party })
    }
  }
  return groups
}

function AreaCard({ reportId }) {
  const [area, setArea] = useState({ status: 'loading', groups: [] })

  useEffect(() => {
    let cancelled = false
    supabase.rpc('report_area', { p_report_id: reportId }).then(({ data, error }) => {
      if (cancelled) return
      setArea(error ? { status: 'error', groups: [] } : { status: 'ok', groups: groupByArea(data ?? []) })
    })
    return () => {
      cancelled = true
    }
  }, [reportId])

  // The report is saved either way. Area details are extra: show the card only
  // when an area was found, so a saved report never looks like a failure.
  if (area.status === 'loading') {
    return <p className="mt-6 text-sm text-neutral-400">Finding the area…</p>
  }
  if (area.status === 'error' || area.groups.length === 0) return null

  return (
    <div className="mt-6 rounded-xl bg-neutral-50 p-4 text-left" aria-live="polite">
      <ul className="flex flex-col gap-3">
        {area.groups.map((g) => (
          <li key={`${g.level}:${g.name}`}>
            <p className="text-xs text-neutral-400">{LEVEL_LABELS[g.level] ?? g.level}</p>
            <p className="text-sm font-medium text-neutral-900">{g.name}</p>
            {g.officials.map((o) => (
              <p key={`${o.role}:${o.name}`} className="text-sm text-neutral-500">
                {ROLE_LABELS[o.role] ?? o.role}: {o.name}
                {o.party ? ` · ${o.party}` : ''}
              </p>
            ))}
          </li>
        ))}
      </ul>
    </div>
  )
}

export default function ReportSuccess({ reportId, onDone, onReportAnother }) {
  return (
    <div className="mt-6 text-center">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-brand-growth">
        <CheckIcon className="size-6 text-brand-action" />
      </div>
      <p role="status" className="mt-3 text-base font-medium text-neutral-900">
        Report submitted
      </p>
      <p className="text-sm text-neutral-500">It is now on the public map</p>

      <AreaCard reportId={reportId} />

      <div className="mt-6 flex flex-col gap-3">
        <button
          type="button"
          onClick={onDone}
          className="h-14 w-full rounded-full bg-neutral-900 text-base font-medium text-white"
        >
          Done
        </button>
        <button
          type="button"
          onClick={onReportAnother}
          className="h-12 w-full rounded-full border border-neutral-200 bg-white text-base text-neutral-900"
        >
          Report another
        </button>
      </div>
    </div>
  )
}
