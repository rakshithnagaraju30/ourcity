// Vehicle classes (vehicles.vehicle_class). Shown next to every
// registration number, so a two-wheeler or a bus billed as a garbage truck
// is obvious at a glance.
export const VEHICLE_CLASSES = [
  { value: 'auto_tipper', label: 'Auto tipper' },
  { value: 'compactor', label: 'Compactor' },
  { value: 'tipper_truck', label: 'Tipper truck' },
  { value: 'tractor_trailer', label: 'Tractor trailer' },
  { value: 'sweeping_machine', label: 'Sweeping machine' },
  { value: 'e_rickshaw', label: 'E-rickshaw' },
  { value: 'other', label: 'Other' },
]

export function vehicleClassLabel(value) {
  return VEHICLE_CLASSES.find((c) => c.value === value)?.label ?? value ?? '—'
}

export const SHIFTS = [
  { value: 'morning', label: 'Morning' },
  { value: 'afternoon', label: 'Afternoon' },
  { value: 'night', label: 'Night' },
]

// "DL1CAB1234" -> "DL 1C AB 1234" for reading; storage stays unspaced.
export function formatPlate(plate) {
  const m = String(plate ?? '').match(/^([A-Z]{2})(\d{1,2})([A-Z]{0,3})(\d{1,4})$/)
  if (!m) return plate ?? ''
  return [m[1], m[2], m[3], m[4]].filter(Boolean).join(' ')
}
