// Local storage for people and posture check-ins (IndexedDB, falls back to memory).
// Nothing is uploaded anywhere; export/import gives a portable backup file.

const DB_NAME = 'strainmap-track';
const DB_VER = 1;

let dbP = null;
let memory = null; // { people: Map, checkins: Map } when IndexedDB is unavailable
export let persistent = true;

function openDb() {
  if (dbP) return dbP;
  dbP = new Promise((resolve) => {
    let req;
    try { req = indexedDB.open(DB_NAME, DB_VER); } catch (e) { resolve(null); return; }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('people')) db.createObjectStore('people', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('checkins')) {
        const s = db.createObjectStore('checkins', { keyPath: 'id' });
        s.createIndex('personId', 'personId');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  }).then((db) => {
    if (!db) { persistent = false; memory = { people: new Map(), checkins: new Map() }; }
    return db;
  });
  return dbP;
}

function tx(db, store, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let out;
    Promise.resolve(fn(s)).then((v) => { out = v; });
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}
const reqP = (r) => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });

export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);

export async function listPeople() {
  const db = await openDb();
  const all = db ? await tx(db, 'people', 'readonly', (s) => reqP(s.getAll())) : [...memory.people.values()];
  return all.sort((a, b) => a.createdAt - b.createdAt);
}
export async function savePerson(p) {
  const db = await openDb();
  if (!db) { memory.people.set(p.id, p); return p; }
  await tx(db, 'people', 'readwrite', (s) => s.put(p));
  return p;
}
export async function deletePerson(id) {
  const db = await openDb();
  const cs = await listCheckins(id);
  if (!db) { memory.people.delete(id); for (const c of cs) memory.checkins.delete(c.id); return; }
  await tx(db, 'people', 'readwrite', (s) => s.delete(id));
  await tx(db, 'checkins', 'readwrite', (s) => { for (const c of cs) s.delete(c.id); });
}

export async function listCheckins(personId) {
  const db = await openDb();
  const all = db
    ? await tx(db, 'checkins', 'readonly', (s) => reqP(s.index('personId').getAll(personId)))
    : [...memory.checkins.values()].filter((c) => c.personId === personId);
  return all.sort((a, b) => (a.date === b.date ? a.createdAt - b.createdAt : a.date < b.date ? -1 : 1));
}
export async function saveCheckin(c) {
  const db = await openDb();
  if (!db) { memory.checkins.set(c.id, c); return c; }
  await tx(db, 'checkins', 'readwrite', (s) => s.put(c));
  return c;
}
export async function deleteCheckin(id) {
  const db = await openDb();
  if (!db) { memory.checkins.delete(id); return; }
  await tx(db, 'checkins', 'readwrite', (s) => s.delete(id));
}

// ---------------------------------------------------------------------------
// Backup: one JSON file with images as data URLs and masks as base64
// ---------------------------------------------------------------------------
const blobToDataUrl = (b) => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => reject(r.error); r.readAsDataURL(b); });
const dataUrlToBlob = async (u) => (await fetch(u)).blob();
function u8ToB64(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}
function b64ToU8(b64) {
  const s = atob(b64);
  const u8 = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
  return u8;
}

export async function exportAll() {
  const people = await listPeople();
  const out = { app: 'strainmap', kind: 'posture-tracking-backup', version: 1, exportedAt: new Date().toISOString(), people: [], checkins: [] };
  for (const p of people) {
    out.people.push(p);
    for (const c of await listCheckins(p.id)) {
      const photos = [];
      for (const ph of c.photos) {
        photos.push({ ...ph, blob: undefined, image: await blobToDataUrl(ph.blob), mask: ph.mask ? { w: ph.mask.w, h: ph.mask.h, b64: u8ToB64(ph.mask.data) } : null });
      }
      out.checkins.push({ ...c, photos });
    }
  }
  return new Blob([JSON.stringify(out)], { type: 'application/json' });
}

// Returns { people, checkins } counts added or updated
export async function importAll(file) {
  const data = JSON.parse(await file.text());
  if (!data || data.kind !== 'posture-tracking-backup') throw new Error('This file is not a Strainmap posture backup.');
  for (const p of data.people || []) await savePerson(p);
  let n = 0;
  for (const c of data.checkins || []) {
    const photos = [];
    for (const ph of c.photos || []) {
      const { image, ...rest } = ph;
      photos.push({ ...rest, blob: await dataUrlToBlob(image), mask: ph.mask ? { w: ph.mask.w, h: ph.mask.h, data: b64ToU8(ph.mask.b64) } : null });
    }
    await saveCheckin({ ...c, photos });
    n++;
  }
  return { people: (data.people || []).length, checkins: n };
}
