// Persistent file library in IndexedDB (survives app restarts).
const DB_NAME = 'prism-pdf';
const STORE = 'files';
let dbp;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const rq = indexedDB.open(DB_NAME, 1);
    rq.onupgradeneeded = () => rq.result.createObjectStore(STORE, { keyPath: 'id' });
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error);
  });
  return dbp;
}

function tx(mode, fn) {
  return open().then(db => new Promise((res, rej) => {
    const t = db.transaction(STORE, mode);
    const out = fn(t.objectStore(STORE));
    t.oncomplete = () => res(out && out.result !== undefined ? out.result : undefined);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  }));
}

export function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

export const putFile = rec => tx('readwrite', s => s.put(rec));
export const getFile = id => tx('readonly', s => s.get(id));
export const delFile = id => tx('readwrite', s => s.delete(id));
export async function listFiles() {
  const all = await tx('readonly', s => s.getAll());
  return (all || []).sort((a, b) => b.created - a.created);
}
