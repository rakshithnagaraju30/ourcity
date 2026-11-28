import { useState } from 'react'
import ContractorsTab from './ContractorsTab'
import VehiclesTab from './VehiclesTab'
import AssignmentsTab from './AssignmentsTab'

// /dashboard/registry — who is accountable (contractors), what they run
// (vehicles, class next to every plate), and who drives what today.
// Contracts are signed at city level, so the registry belongs to city-scope
// admins; a zone admin gets the day's assignments for vehicles in their zone.
// Everything is measured per contractor and per vehicle, never per person.

const TABS = [
  { id: 'contractors', label: 'Contractors', cityOnly: true },
  { id: 'vehicles', label: 'Vehicles', cityOnly: true },
  { id: 'assignments', label: 'Assignments', cityOnly: false },
]

export default function Registry({ admin, settings, defs }) {
  const tabs = TABS.filter((t) => !t.cityOnly || admin.scope === 'city')
  const [tab, setTabState] = useState(() => {
    const id = window.location.hash.replace('#', '')
    return tabs.some((t) => t.id === id) ? id : tabs[0].id
  })

  function setTab(id) {
    window.history.replaceState(null, '', `/dashboard/registry#${id}`)
    setTabState(id)
  }

  return (
    <div className="mx-auto max-w-6xl p-8">
      <h1 className="text-base font-medium">Registry</h1>
      <div className="mt-4 flex gap-2" role="tablist" aria-label="Registry">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`h-10 rounded-full px-4 text-sm font-medium ${
              tab === t.id ? 'bg-neutral-900 text-white' : 'border border-neutral-200 bg-white text-neutral-900'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {admin.scope !== 'city' && (
        <p className="mt-3 text-sm text-neutral-500">Contractors and vehicles are managed by the city-level admin.</p>
      )}
      <div className="mt-6" role="tabpanel">
        {tab === 'contractors' && <ContractorsTab admin={admin} settings={settings} defs={defs} />}
        {tab === 'vehicles' && <VehiclesTab admin={admin} settings={settings} />}
        {tab === 'assignments' && <AssignmentsTab />}
      </div>
    </div>
  )
}
