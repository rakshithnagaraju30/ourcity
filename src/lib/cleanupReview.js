import { supabaseConfig } from './supabase'

export const CLEANUP_COMPLAINTS = {
  different_location: 'The photo shows a different location',
  still_present: 'Garbage is still present',
  partial: 'The spot was only partially cleaned',
  unclear: 'The cleanup photo is unclear or misleading',
  other: 'Other',
}

export const CLEANUP_REVIEW_UPDATE = 'ourcity:cleanup-review-update'

const PHOTO_PREFIX = '/storage/v1/object/public/report-photos/'

export function cleanupPhotoUrl(path) {
  return path?.startsWith(PHOTO_PREFIX) ? `${supabaseConfig.url.replace(/\/$/, '')}${path}` : path
}
