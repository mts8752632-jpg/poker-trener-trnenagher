// История ответов в IndexedDB + настройки в localStorage.
const DB_NAME = 'poker-trener';
const DB_VERSION = 1;
const STORE = 'answers';

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const st = db.createObjectStore(STORE, { keyPath: 'id' });
        st.createIndex('ts', 'ts');
        st.createIndex('spotId', 'spotId');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx(mode, fn) {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const t = db.transaction(STORE, mode);
        const st = t.objectStore(STORE);
        let result;
        Promise.resolve(fn(st, (r) => (result = r))).catch(reject);
        t.oncomplete = () => resolve(result);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      }),
  );
}

export function addAnswer(a) {
  return tx('readwrite', (st) => st.put(a));
}

export function putMany(list) {
  return tx('readwrite', (st) => {
    for (const a of list) st.put(a);
  });
}

export function getAllAnswers() {
  return tx('readonly', (st, set) => {
    const req = st.getAll();
    req.onsuccess = () => set((req.result || []).sort((a, b) => a.ts - b.ts));
  });
}

export function clearAnswers() {
  return tx('readwrite', (st) => st.clear());
}

export async function requestPersist() {
  try {
    if (navigator.storage && navigator.storage.persist) return await navigator.storage.persist();
  } catch (e) {}
  return false;
}

const SETTINGS_KEY = 'poker-trener-settings';
export function loadSettings(defaults) {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) return Object.assign({}, defaults, JSON.parse(raw));
  } catch (e) {}
  return Object.assign({}, defaults);
}
export function saveSettings(s) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch (e) {}
}
