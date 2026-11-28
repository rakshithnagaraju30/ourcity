// What every number on the dashboard means, shown on hover / focus.
// Built from dashboard_settings(), so a definition can never disagree
// with the SQL that computes the number.

export function definitions(s) {
  const sla = s?.sla_hours ?? {}
  const radius = s?.reopen_radius_m ?? 50
  const stale = s?.stale_after_days ?? 7
  const minRec = s?.black_spot_min_recurrences ?? 2
  const minMonths = s?.black_spot_min_active_months ?? 3
  const windowDays = s?.hotspot_window_days ?? 180
  const hex = s?.hex_cell_across_m ?? 150
  return {
    open: 'Reports on the public map that are not marked cleared. A report that was reopened counts as open again.',
    median:
      'Median hours from a report being made to it being marked cleared, over reports whose current clearance stands. The median, not the average: one spot left open for a year cannot make a ward that usually clears in a day look broken.',
    sla: `Open reports past their deadline. Deadlines follow the Swachhata app: ${sla.garbage_pile ?? 12} h for garbage piles, overflowing bins and burning waste; ${sla.debris ?? 48} h for construction debris, dead animals and anything else.`,
    reopen: `Of the reports ever marked cleared, the share that were reopened afterwards. A report is reopened when (a) its clearance photo is rejected — by two community "not clean" votes or by the office's check — or (b) a new report is made within ${radius} m of it after it was marked cleared. The first time it was marked cleared is kept for good, so a later clearance never hides the false one.`,
    blackSpots: `Hexagonal cells about ${hex} m across where, in the last ${windowDays} days, garbage came back after being marked clean at least ${minRec} times, with reports in at least ${minMonths} different months.`,
    clearedWeek: 'Reports marked cleared in the last 7 days whose clearance still stands (not rejected or reopened since).',
    stale: `Open for more than ${stale} days.`,
    recurrences: 'Reports made in this cell after an earlier report in the same cell had already been marked clean.',
    activeMonths: 'Different calendar months in which this cell had at least one report.',
    total: `All reports in this cell in the last ${windowDays} days.`,
    daysSince: 'Days since the most recent report in this cell.',
    cleared: 'Reports whose current status is cleared.',
    chart: 'Reports made per day, and reports marked cleared per day (India time). A clearance that was later rejected or reopened no longer counts on the day it was made.',
  }
}

// The registry's numbers. All per contractor or per vehicle — never per person.
export function registryDefinitions(r) {
  const days = r?.performance_period_days ?? 30
  return {
    ghost: `Registered, active vehicles with ZERO recorded activity in the last ${days} days: no clearance by a worker assigned to them, no route-sheet clearing, no GPS ping. Idle, misassigned, or not real.`,
    active: `Vehicles with at least one recorded activity in the last ${days} days: a clearance by a worker assigned to that vehicle that day (not rejected), a route-sheet clearing, or a GPS ping.`,
    vehicles: 'Registered vehicles of this contractor that are marked active.',
    wards: 'Wards this contractor is accountable for. A whole zone counts as all of its wards.',
    reopen: `Of the reports in these wards in the last ${days} days that were ever marked cleared, the share that were reopened afterwards (clearance rejected, or reported again within 50 m). Same definition as the dashboard.`,
    missed: `"The van didn't come" reports from residents in these wards in the last ${days} days. One per phone per ward per day. Independent of the contractor's own records.`,
    sla: `Reports in these wards in the last ${days} days that were cleared after their SLA deadline, or are still open past it.`,
    reports: `Reports made in these wards in the last ${days} days.`,
    lastActive: 'The most recent recorded activity of any kind, at any time.',
  }
}

// Reopen-rate column: three steps of one blue ramp (dataviz sequential).
// Breaks are display choices, not data rules; tune once real data arrives.
export const REOPEN_STEPS = [
  { below: 0.1, className: 'bg-[#cce3fd] text-neutral-900', label: 'under 10%' },
  { below: 0.25, className: 'bg-[#84b9f3] text-neutral-900', label: '10–25%' },
  { below: Infinity, className: 'bg-[#1b64be] text-white', label: '25% or more' },
]

export function reopenStep(rate) {
  if (rate == null) return null
  return REOPEN_STEPS.find((s) => Number(rate) < s.below)
}

// Hex cells on the map, shaded by recurrences (same blue ramp, light -> dark).
export const RECURRENCE_STEPS = [
  { min: 0, color: '#cce3fd', label: '0' },
  { min: 1, color: '#84b9f3', label: '1' },
  { min: 2, color: '#338ced', label: '2–3' },
  { min: 4, color: '#1757ac', label: '4+' },
]
