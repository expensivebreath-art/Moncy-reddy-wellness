/* Same-browser lifecycle log. pagehide is an observation, never proof of closure. */
(function () {
  'use strict';
  const pendingKey = 'moncy-activity-pending-v1';
  const now = () => new Date().toISOString();
  const session = { id: crypto.randomUUID(), openedAt: now(), lastActiveAt: now(), pageHiddenAt: '', pageLeftAt: '', closedAt: '', timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, navigationType: performance.getEntriesByType('navigation')[0]?.type || 'navigate', status: 'Open; exact close not observed', events: [] };
  let dbPromise, persistenceError = '';
  const db = () => dbPromise ||= new Promise((resolve, reject) => {
    const request = indexedDB.open('moncy-activity-v1', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('sessions', { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  async function put(row) {
    const database = await db();
    return new Promise((resolve, reject) => {
      const tx = database.transaction('sessions', 'readwrite'); tx.objectStore('sessions').put(row);
      tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error);
    });
  }
  function backup() { try { localStorage.setItem(pendingKey + ':' + session.id, JSON.stringify(session)); } catch (_) { persistenceError = 'Local activity backup is unavailable.'; } }
  async function persist() { backup(); try { await put(structuredClone(session)); } catch (_) { persistenceError = 'Activity history cannot be persisted in this browser.'; } }
  function record(event, detail = '') { const at = now(); session.events.push({ event, at, detail }); if (document.visibilityState === 'visible') session.lastActiveAt = at; persist(); }
  async function recover() {
    try {
      const keys = Object.keys(localStorage).filter(k => k.startsWith(pendingKey + ':'));
      for (const key of keys) { const row = JSON.parse(localStorage.getItem(key)); if (row?.id) await put(row); }
    } catch (_) { persistenceError = 'Some activity history may be unavailable.'; }
  }
  record('opened', session.navigationType);
  recover();
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { session.pageHiddenAt = now(); session.status = 'Hidden; closing time unknown'; record('hidden', 'May be tab switch, app backgrounding, or closing'); }
    else { session.status = 'Open; exact close not observed'; record('visible'); }
  });
  window.addEventListener('pagehide', event => {
    session.pageLeftAt = now(); session.status = event.persisted ? 'Page cached; may return' : 'Page left; may be close, reload, or navigation';
    record('pagehide', session.status); backup();
  });
  window.addEventListener('pageshow', event => { if (event.persisted) { session.status = 'Open; returned from page cache'; record('returned'); } });
  setInterval(() => { if (!document.hidden) { session.lastActiveAt = now(); persist(); } }, 15000);
  window.MoncyActivity = {
    async rows() {
      await recover(); await persist();
      try {
        const database = await db();
        return await new Promise((resolve, reject) => {
          const request = database.transaction('sessions').objectStore('sessions').getAll();
          request.onsuccess = () => resolve(request.result.sort((a, b) => a.openedAt.localeCompare(b.openedAt)));
          request.onerror = () => reject(request.error);
        });
      } catch (_) {
        const rows = new Map([[session.id, structuredClone(session)]]);
        try { for (const key of Object.keys(localStorage).filter(k => k.startsWith(pendingKey + ':'))) { const row = JSON.parse(localStorage.getItem(key)); rows.set(row.id, row); } } catch (_) { /* Include current session when storage is blocked. */ }
        return [...rows.values()];
      }
    },
    get warning() { return persistenceError; }
  };
})();

