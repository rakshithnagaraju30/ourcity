// Why a chronic spot keeps coming back. Values match spots.cause / reports.cause_guess.
export const CAUSES = [
  { value: 'no_bin_nearby', question: "There's no bin nearby", remedy: 'Needs a bin' },
  { value: 'van_does_not_come', question: 'The garbage van never comes here', remedy: 'Route gap — van never comes here' },
  { value: 'van_timing', question: 'The van comes at the wrong time', remedy: "Collection time doesn't match" },
  { value: 'construction_debris', question: "It's construction debris", remedy: 'Needs enforcement, not collection' },
  { value: 'commercial_dumping', question: 'A shop or business dumps here', remedy: 'A business is responsible' },
]

export const UNKNOWN_CAUSE_HEADING = 'Cause not known yet'
