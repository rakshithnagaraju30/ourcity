export function rankWards(features, missed, mode) {
  const rows = features.map((ward) => {
    const p = ward.properties
    const count = mode === 'missed' ? (missed ? missed.get(p.code) ?? 0 : null) : p.open_count
    const resolved = p.total_count == null ? null : p.total_count - p.open_count
    return { ward, count, resolved, percent: p.total_count ? Math.round(100 * resolved / p.total_count) : null }
  })
  rows.sort((a, b) => (b.count ?? -1) - (a.count ?? -1) || a.ward.properties.name.localeCompare(b.ward.properties.name, 'en', { numeric: true }))
  return rows.map((r, i) => ({ ...r, rank: r.count == null ? null : i + 1 }))
}
