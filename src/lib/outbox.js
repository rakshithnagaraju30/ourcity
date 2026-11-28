// A small persistent queue for driver actions, so work done with no signal
// is sent later. Stored in IndexedDB (photos are blobs); falls back to memory
// when IndexedDB is unavailable, so the page still works, just without
// surviving a reload.

const DB_NAME = 'our-city-outbox'
const STORE = 'jobs'

let dbPromise = null
const memory = new Map()
let memoryId = 0

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, 1)
        req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true })
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => resolve(null)
      } catch {
        resolve(null)
      }
    })
  }
  return dbPromise
}

function run(mode, fn) {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, mode)
        const req = fn(tx.objectStore(STORE))
        tx.oncomplete = () => resolve(req?.result)
        tx.onerror = () => reject(tx.error)
      }),
  )
}

export async function outboxAll() {
  if (!(await openDb())) return [...memory.values()]
  return run('readonly', (store) => store.getAll())
}

export async function outboxPut(job) {
  if (!(await openDb())) {
    const id = job.id ?? ++memoryId
    memory.set(id, { ...job, id })
    return id
  }
  return run('readwrite', (store) => store.put(job))
}

export async function outboxRemove(id) {
  if (!(await openDb())) {
    memory.delete(id)
    return
  }
  await run('readwrite', (store) => store.delete(id))
}
