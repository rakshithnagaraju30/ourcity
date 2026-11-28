import { useCallback, useEffect, useMemo, useState } from 'react'
import { opsSupabase } from '../../lib/opsSupabase'
import { WORKER_AUTH_MODE, normalizePhone } from '../../lib/workerAuth'
import { XIcon } from '../../components/icons'

function weekStart() {
  // Monday 00:00, India time.
  const ist = new Date(Date.now() + 5.5 * 3600000)
  const day = (ist.getUTCDay() + 6) % 7
  ist.setUTCDate(ist.getUTCDate() - day)
  ist.setUTCHours(0, 0, 0, 0)
  return new Date(ist.getTime() - 5.5 * 3600000).toISOString()
}

async function signInLink(workerId) {
  const { data, error } = await opsSupabase.functions.invoke('worker-access', {
    body: { worker_id: workerId, magic_link: WORKER_AUTH_MODE === 'magicLink', redirect_to: `${window.location.origin}/work/` },
  })
  if (error) {
    let detail = ''
    try {
      detail = (await error.context?.json())?.error ?? ''
    } catch {
      // not JSON
    }
    return { error: detail || 'The sign-in service is not reachable. (Locally, run: npm run ops:accounts -- --local)' }
  }
  return { link: data?.link ?? null }
}

export default function Workers({ office }) {
  const [workers, setWorkers] = useState(null)
  const [wards, setWards] = useState([])
  const [weekCounts, setWeekCounts] = useState({})
  const [error, setError] = useState(null)
  const [editing, setEditing] = useState(null) // null | 'new' | worker
  const [access, setAccess] = useState(null) // { worker, link?, error?, busy }

  const load = useCallback(async () => {
    const [w, j, c] = await Promise.all([
      opsSupabase
        .from('workers')
        .select('id, name, phone, is_active, auth_user_id, worker_areas(jurisdiction_id)')
        .order('name'),
      // RLS returns only this office's wards.
      opsSupabase.from('jurisdictions').select('id, name, code').eq('level', 'ward').order('name'),
      opsSupabase.from('clearances').select('worker_id').gte('created_at', weekStart()),
    ])
    if (w.error || j.error || c.error) {
      setError("Couldn't load workers.")
      return
    }
    setError(null)
    setWorkers(w.data)
    setWards(j.data)
    const counts = {}
    for (const row of c.data) counts[row.worker_id] = (counts[row.worker_id] ?? 0) + 1
    setWeekCounts(counts)
  }, [])

  useEffect(() => {
    // Loads asynchronously; state is only set once the request returns.
    Promise.resolve().then(load)
  }, [load])

  const wardName = useMemo(() => Object.fromEntries(wards.map((w) => [w.id, w.name])), [wards])

  async function toggleActive(worker) {
    const { error } = await opsSupabase.from('workers').update({ is_active: !worker.is_active }).eq('id', worker.id)
    if (error) setError("Couldn't change that worker.")
    load()
  }

  async function makeLink(worker) {
    setAccess({ worker, busy: true })
    setAccess({ worker, ...(await signInLink(worker.id)) })
    load()
  }

  return (
    <section>
      <div className="flex items-center justify-between">
        <h1 className="text-base font-medium">Workers</h1>
        <button type="button" onClick={() => setEditing('new')} className="h-10 rounded-full bg-neutral-900 px-5 text-sm font-medium text-white">
          Add worker
        </button>
      </div>
      {error && <p className="mt-4 text-sm text-red-600">{error}</p>}

      <div className="mt-6 overflow-x-auto rounded-xl border border-neutral-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-neutral-200 text-xs text-neutral-500">
            <tr>
              <th className="px-4 py-3 font-medium">Name</th>
              <th className="px-4 py-3 font-medium">Phone</th>
              <th className="px-4 py-3 font-medium">Wards</th>
              <th className="px-4 py-3 font-medium">Cleared this week</th>
              <th className="px-4 py-3 font-medium">Active</th>
              <th className="px-4 py-3 font-medium">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {workers === null && (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-neutral-400">
                  Loading…
                </td>
              </tr>
            )}
            {workers?.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-neutral-500">
                  No workers yet. Add the first one.
                </td>
              </tr>
            )}
            {workers?.map((w) => (
              <tr key={w.id} className="border-b border-neutral-100 last:border-0">
                <td className="px-4 py-3 font-medium text-neutral-900">{w.name}</td>
                <td className="px-4 py-3 font-mono text-xs text-neutral-700">{w.phone}</td>
                <td className="max-w-xs px-4 py-3 text-neutral-700">
                  {w.worker_areas.length ? w.worker_areas.map((a) => wardName[a.jurisdiction_id] ?? a.jurisdiction_id).join(', ') : '—'}
                </td>
                <td className="px-4 py-3 text-neutral-900">{weekCounts[w.id] ?? 0}</td>
                <td className="px-4 py-3">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={w.is_active}
                    aria-label={`${w.name} active`}
                    onClick={() => toggleActive(w)}
                    className={`relative h-6 w-11 rounded-full transition-colors ${w.is_active ? 'bg-neutral-900' : 'bg-neutral-200'}`}
                  >
                    <span className={`absolute top-0.5 size-5 rounded-full bg-white shadow-sm transition-all ${w.is_active ? 'left-[22px]' : 'left-0.5'}`} />
                  </button>
                </td>
                <td className="px-4 py-3 text-right whitespace-nowrap">
                  <button type="button" onClick={() => setEditing(w)} className="h-9 rounded-full px-3 text-sm text-neutral-700 hover:bg-neutral-100">
                    Edit
                  </button>
                  {w.is_active && (
                    <button type="button" onClick={() => makeLink(w)} className="h-9 rounded-full px-3 text-sm text-neutral-700 hover:bg-neutral-100">
                      {WORKER_AUTH_MODE === 'magicLink' ? 'Sign-in link' : 'Enable login'}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editing && (
        <WorkerForm
          office={office}
          wards={wards}
          worker={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(saved, isNew) => {
            setEditing(null)
            load()
            if (isNew) makeLink(saved)
          }}
        />
      )}
      {access && <AccessDialog access={access} onClose={() => setAccess(null)} />}
    </section>
  )
}

function Modal({ title, onClose, children }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-20 flex items-center justify-center p-4">
      <button type="button" aria-label="Close" tabIndex={-1} onClick={onClose} className="absolute inset-0 bg-black/40" />
      <div role="dialog" aria-modal="true" aria-label={title} className="relative max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-xl bg-white p-6 shadow-lg">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-medium">{title}</h2>
          <button type="button" aria-label="Close" onClick={onClose} className="flex size-10 items-center justify-center rounded-full text-neutral-500 hover:bg-neutral-100">
            <XIcon />
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}

function WorkerForm({ wards, worker, onClose, onSaved, office }) {
  const [name, setName] = useState(worker?.name ?? '')
  const [phone, setPhone] = useState(worker?.phone ?? '')
  const [selected, setSelected] = useState(() => new Set((worker?.worker_areas ?? []).map((a) => a.jurisdiction_id)))
  const [filter, setFilter] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const shown = wards.filter((w) => `${w.name} ${w.code}`.toLowerCase().includes(filter.trim().toLowerCase()))

  function toggle(id) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function save(e) {
    e.preventDefault()
    const normalized = normalizePhone(phone)
    if (!name.trim()) return setError('Enter a name.')
    if (!normalized) return setError('Enter a 10-digit mobile number.')
    if (selected.size === 0) return setError('Pick at least one ward.')
    setBusy(true)
    setError(null)

    let id = worker?.id
    if (worker) {
      const { error } = await opsSupabase
        .from('workers')
        .update({ name: name.trim(), phone: normalized })
        .eq('id', worker.id)
      if (error) return fail(error)
    } else {
      const { data, error } = await opsSupabase
        .from('workers')
        .insert({ office_id: office.id, name: name.trim(), phone: normalized })
        .select('id, name, phone')
        .single()
      if (error) return fail(error)
      id = data.id
    }

    // Wards: add new ones, remove unticked ones. RLS refuses wards outside this zone.
    const before = new Set((worker?.worker_areas ?? []).map((a) => a.jurisdiction_id))
    const add = [...selected].filter((j) => !before.has(j)).map((j) => ({ worker_id: id, jurisdiction_id: j }))
    const remove = [...before].filter((j) => !selected.has(j))
    if (add.length) {
      const { error } = await opsSupabase.from('worker_areas').insert(add)
      if (error) return fail(error)
    }
    if (remove.length) {
      const { error } = await opsSupabase.from('worker_areas').delete().eq('worker_id', id).in('jurisdiction_id', remove)
      if (error) return fail(error)
    }
    setBusy(false)
    onSaved({ id, name: name.trim(), phone: normalized }, !worker)
  }

  function fail(error) {
    setBusy(false)
    setError(error.code === '23505' ? 'A worker with this phone number already exists.' : "Couldn't save. Try again.")
  }

  return (
    <Modal title={worker ? `Edit ${worker.name}` : 'Add worker'} onClose={onClose}>
      <form onSubmit={save} className="mt-4 flex flex-col gap-4">
        <label className="flex flex-col gap-1 text-sm text-neutral-500">
          Name
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} className="h-12 rounded-xl border border-neutral-200 px-4 text-base text-neutral-900" />
        </label>
        <label className="flex flex-col gap-1 text-sm text-neutral-500">
          Phone
          <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="98765 43210" className="h-12 rounded-xl border border-neutral-200 px-4 text-base text-neutral-900" />
        </label>
        <fieldset>
          <legend className="text-sm text-neutral-500">
            Standing wards <span className="text-neutral-400">({selected.size} selected)</span>
          </legend>
          <p className="mt-1 text-xs text-neutral-400">
            Used on days this worker has no vehicle assigned. Vehicles are assigned day by day in the dashboard.
          </p>
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Find a ward"
            aria-label="Find a ward"
            className="mt-2 h-10 w-full rounded-xl border border-neutral-200 px-3 text-sm"
          />
          <div className="mt-2 max-h-56 overflow-y-auto rounded-xl border border-neutral-200 p-1">
            {shown.map((w) => (
              <label key={w.id} className="flex h-10 cursor-pointer items-center gap-3 rounded-lg px-3 text-sm hover:bg-neutral-50">
                <input type="checkbox" checked={selected.has(w.id)} onChange={() => toggle(w.id)} className="size-4 accent-neutral-900" />
                <span className="flex-1 text-neutral-900">{w.name}</span>
                <span className="font-mono text-xs text-neutral-400">#{w.code}</span>
              </label>
            ))}
            {shown.length === 0 && <p className="px-3 py-2 text-sm text-neutral-400">No ward matches.</p>}
          </div>
        </fieldset>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button type="submit" disabled={busy} className="h-12 rounded-full bg-neutral-900 text-base font-medium text-white disabled:bg-neutral-200 disabled:text-neutral-400">
          {busy ? 'Saving…' : worker ? 'Save' : 'Add worker'}
        </button>
      </form>
    </Modal>
  )
}

function AccessDialog({ access, onClose }) {
  const [copied, setCopied] = useState(false)
  const { worker, link, error, busy } = access
  const digits = (worker.phone ?? '').replace(/\D/g, '')
  const whatsapp = link
    ? `https://wa.me/${digits}?text=${encodeURIComponent(`Your sign-in link for the Our City work app (open it once on your phone): ${link}`)}`
    : null

  async function copy() {
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }

  return (
    <Modal title={`Sign-in for ${worker.name}`} onClose={onClose}>
      {busy && <p className="mt-4 text-sm text-neutral-500">Preparing…</p>}
      {error && <p className="mt-4 text-sm text-red-600">{error}</p>}
      {!busy && !error && !link && (
        <p className="mt-4 text-sm text-neutral-700">Login ready. {worker.name} can now sign in with an SMS code on {worker.phone}.</p>
      )}
      {link && (
        <div className="mt-4 flex flex-col gap-3">
          <p className="text-sm text-neutral-700">
            Send this one-time link to {worker.name}. Opening it on their phone signs them in; they stay signed in.
          </p>
          <input readOnly value={link} aria-label="Sign-in link" onFocus={(e) => e.target.select()} className="h-10 rounded-xl border border-neutral-200 px-3 font-mono text-xs text-neutral-700" />
          <div className="flex gap-2">
            <button type="button" onClick={copy} className="h-10 flex-1 rounded-full border border-neutral-200 bg-white text-sm font-medium text-neutral-900">
              {copied ? 'Copied' : 'Copy link'}
            </button>
            <a href={whatsapp} target="_blank" rel="noopener noreferrer" className="flex h-10 flex-1 items-center justify-center rounded-full bg-neutral-900 text-sm font-medium text-white">
              Share on WhatsApp
            </a>
          </div>
        </div>
      )}
    </Modal>
  )
}
