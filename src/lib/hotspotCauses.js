// Root causes an admin can set on a hotspot cell. Values match
// hotspot_causes.cause. Each one names the ACTION that stops the spot coming
// back — never "clean it again": rapid clean-up alone does not stop
// recurrence, so a black spot must lead to a fix of its cause.
export const HOTSPOT_CAUSES = [
  { value: 'no_bin_nearby', label: 'No bin nearby', action: 'Install a bin or collection point within walking distance.' },
  { value: 'route_gap', label: 'Route gap', action: 'Add this spot to a collection route; the van does not pass here.' },
  { value: 'collection_timing', label: 'Collection timing', action: 'Move the collection time to when people actually put waste out.' },
  { value: 'construction_debris', label: 'Construction debris', action: 'Enforce debris rules on the builder and arrange a C&D waste pickup.' },
  { value: 'commercial_generator', label: 'Commercial generator', action: 'Require the shop or business producing it to arrange its own collection.' },
  { value: 'unknown', label: 'Unknown', action: 'Find the cause first: visit at the time the waste is dumped and ask nearby.' },
]

export function causeInfo(value) {
  return HOTSPOT_CAUSES.find((c) => c.value === value) ?? HOTSPOT_CAUSES[HOTSPOT_CAUSES.length - 1]
}
