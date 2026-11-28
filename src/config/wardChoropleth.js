// Ward colours by OPEN report count. TUNE THESE once real data arrives: the
// right breaks depend entirely on the actual distribution. A ward is coloured
// by the last step whose `min` it reaches. Stepped (not interpolated) so a few
// wards with huge counts do not wash every other ward out.
export const WARD_STEPS = [
  { min: 0, color: '#FDF2F0' },
  { min: 1, color: '#FADDD7' }, // 1–4
  { min: 5, color: '#F5C0B5' }, // 5–14
  { min: 15, color: '#EE9B8A' }, // 15–39
  { min: 40, color: '#E2705A' }, // 40–99
  { min: 100, color: '#C9452C' }, // 100+
]

export const WARD_FILL_OPACITY = 0.55
export const WARD_FILL_OPACITY_HOVER = 0.75

// MapLibre 'step' expression built from WARD_STEPS.
export function wardFillColor() {
  const [first, ...rest] = WARD_STEPS
  return ['step', ['coalesce', ['get', 'open_count'], 0], first.color, ...rest.flatMap((s) => [s.min, s.color])]
}
