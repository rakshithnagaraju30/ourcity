// Decorative icons. Always aria-hidden; the control around them carries the label.
const base = { 'aria-hidden': true, fill: 'none', stroke: 'currentColor', strokeWidth: 1.75, viewBox: '0 0 24 24' }

export function CameraIcon({ className = 'size-6' }) {
  return (
    <svg {...base} className={className} strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2l1.5-2h6l1.5 2h2A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z" />
      <circle cx="12" cy="13" r="3.5" />
    </svg>
  )
}

export function PinIcon({ className = 'size-4' }) {
  return (
    <svg {...base} className={className} strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z" />
      <circle cx="12" cy="10" r="2.25" />
    </svg>
  )
}

export function XIcon({ className = 'size-5' }) {
  return (
    <svg {...base} className={className} strokeLinecap="round">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  )
}

export function CheckIcon({ className = 'size-6' }) {
  return (
    <svg {...base} className={className} strokeWidth={2.25} strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  )
}

export function Spinner({ className = 'size-5' }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className={`animate-spin ${className}`}>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  )
}

export function ChevronLeftIcon({ className = 'size-5' }) {
  return (
    <svg {...base} className={className} strokeLinecap="round" strokeLinejoin="round">
      <path d="M15 5l-7 7 7 7" />
    </svg>
  )
}

// Waste-type line icons.
export function BagIcon({ className = 'size-7' }) {
  return (
    <svg {...base} className={className} strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 6.5c-2.5 1.8-4 5-4 8.5 0 3 2.5 5 7 5s7-2 7-5c0-3.5-1.5-6.7-4-8.5" />
      <path d="M9 6.5L10 4h4l1 2.5z" />
    </svg>
  )
}

export function BinIcon({ className = 'size-7' }) {
  return (
    <svg {...base} className={className} strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 9h16" />
      <path d="M6 9l1.2 11h9.6L18 9" />
      <path d="M8 6.5c1-1.5 2.5-2 4-1.2M13.5 4.5c1.5-.8 3 0 3.5 1.5" />
    </svg>
  )
}

export function BricksIcon({ className = 'size-7' }) {
  return (
    <svg {...base} className={className} strokeLinejoin="round">
      <rect x="3" y="13" width="8" height="6" rx="1" />
      <rect x="13" y="13" width="8" height="6" rx="1" />
      <rect x="8" y="6" width="8" height="6" rx="1" />
    </svg>
  )
}

export function PawIcon({ className = 'size-7' }) {
  return (
    <svg {...base} className={className} strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 12.5c-2.8 0-5 2.6-5 4.8 0 1.6 1.3 2.2 2.6 2.2 1 0 1.6-.5 2.4-.5s1.4.5 2.4.5c1.3 0 2.6-.6 2.6-2.2 0-2.2-2.2-4.8-5-4.8z" />
      <circle cx="7" cy="9.5" r="1.6" />
      <circle cx="10" cy="6" r="1.6" />
      <circle cx="14" cy="6" r="1.6" />
      <circle cx="17" cy="9.5" r="1.6" />
    </svg>
  )
}

export function FlameIcon({ className = 'size-7' }) {
  return (
    <svg {...base} className={className} strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 21c-3.9 0-6.5-2.6-6.5-6 0-3.2 2.2-5.2 3.5-7.5.5 1.5 1.3 2.5 2.3 3 0-3 1.2-5.5 3.2-7.5.3 3 3.5 5.5 3.5 10.5 0 4.3-2.6 7.5-6 7.5z" />
      <path d="M12 21c-1.5 0-2.7-1.1-2.7-2.7 0-1.6 1.3-2.6 2.2-3.8.9 1.3 3.2 2.3 3.2 4 0 1.5-1.2 2.5-2.7 2.5z" />
    </svg>
  )
}

export function DotsIcon({ className = 'size-7' }) {
  return (
    <svg {...base} className={className} strokeLinecap="round">
      <circle cx="6" cy="12" r="1.25" />
      <circle cx="12" cy="12" r="1.25" />
      <circle cx="18" cy="12" r="1.25" />
    </svg>
  )
}

export function LocateIcon({ className = 'size-5' }) {
  return (
    <svg {...base} className={className} strokeLinecap="round">
      <circle cx="12" cy="12" r="6.5" />
      <circle cx="12" cy="12" r="2" fill="currentColor" stroke="none" />
      <path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3" />
    </svg>
  )
}

export function ShareIcon({ className = 'size-5' }) {
  return (
    <svg {...base} className={className} strokeLinecap="round" strokeLinejoin="round">
      <circle cx="18" cy="5.5" r="2.5" />
      <circle cx="6" cy="12" r="2.5" />
      <circle cx="18" cy="18.5" r="2.5" />
      <path d="M8.2 10.8l7.6-4.1M8.2 13.2l7.6 4.1" />
    </svg>
  )
}

export function ThumbsUpIcon({ className = 'size-4' }) {
  return (
    <svg {...base} className={className} strokeLinecap="round" strokeLinejoin="round">
      <path d="M7 11v9H4.5A1.5 1.5 0 0 1 3 18.5v-6A1.5 1.5 0 0 1 4.5 11z" />
      <path d="M7 11l3.6-7a2 2 0 0 1 2.9 2.3L12.8 10h5.6a2 2 0 0 1 2 2.4l-1.4 6.4A2 2 0 0 1 17 20.4H7" />
    </svg>
  )
}

export function ShieldIcon({ className = 'size-3.5' }) {
  return (
    <svg {...base} className={className} strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3l7.5 3v5.5c0 4.5-3.2 8.3-7.5 9.5-4.3-1.2-7.5-5-7.5-9.5V6z" />
      <path d="M9 12l2 2 4-4" />
    </svg>
  )
}

export function NavigationIcon({ className = 'size-4' }) {
  return (
    <svg {...base} className={className} strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 4L3.5 10.6l7 2.9 2.9 7z" />
    </svg>
  )
}

export function ChevronRightIcon({ className = 'size-4' }) {
  return (
    <svg {...base} className={className} strokeLinecap="round" strokeLinejoin="round">
      <path d="M9.5 6l6 6-6 6" />
    </svg>
  )
}
