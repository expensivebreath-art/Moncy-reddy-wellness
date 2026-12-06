/* Shared record/export helpers. Existing records are never given invented times. */
(function (root) {
  'use strict';
  const names = { journal: 'Journal', mindEntries: 'Mind states', periods: 'Periods', periodLogs: 'Cycle daily logs', medications: 'Medications', 'water.logs': 'Water logs', checkins: 'Check-ins', planner: 'Planner', goals: 'Goals', favourites: 'Books music quotes', letters: 'Letters', quickNotes: 'Quick notes', garden: 'Garden', comfortNotes: 'Comfort notes', memories: 'Memories', requests: 'Feature requests', 'sanctuary.reflections': 'Reflections', 'sanctuary.goodThings': 'Good things', 'skills.custom': 'Custom skills', 'skills.practice': 'Skill practice', 'skills.practiceEvents': 'Practice timestamps', 'skills.status': 'Skill status', preferences: 'Preferences', profile: 'Profile' };
  Object.assign(names, { 'medications.logs': 'Medication dose logs', 'journal.media': 'Gallery attachments', water: 'Water goal', 'skills.removed': 'Hidden skills', 'preferences.themeCursors': 'Theme cursors', 'preferences.notifications': 'Reminder settings', 'preferences.themeFonts': 'Theme fonts' });
  const date = r => r?.createdAt || r?.at || r?.uploadedAt || '';
  function timestamp(r) {
    const d = date(r);
    if (d && Number.isFinite(Date.parse(d))) return new Date(d).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    const day = r?.date || r?.start;
    return day ? `${day} · time not recorded` : 'Date and time not recorded';
  }
  function find(id, value) {
    if (!id || !value || typeof value !== 'object') return null;
    if (value.id === id) return value;
    for (const v of Object.values(value)) { const found = find(id, v); if (found) return found; }
    return null;
  }
  const isMedia = v => v && typeof v === 'object' && typeof v.url === 'string' && /^(image|video|audio)\//.test(v.type || '');
  function groups(value) {
    const output = [];
    function visit(v, path, parent = {}) {
      const title = names[path] || path.replace(/\./g, ' / ');
      if (Array.isArray(v)) {
        const rows = v.map((item, i) => {
          const base = { ...parent, index: i + 1 };
          if (!item || typeof item !== 'object') return { ...base, value: item };
          const row = { ...base };
          for (const [key, x] of Object.entries(item)) {
            if (Array.isArray(x) && x.some(y => y && typeof y === 'object')) visit(x, path + '.' + key, { parentId: item.id || i + 1, parentName: item.name || item.title || '' });
            else if (Array.isArray(x)) row[key] = x.map(y => isMedia(y) ? `${y.name} (${y.type}, ${y.size} bytes) ${y.url}` : y).join('\n');
            else if (x && typeof x === 'object') row[key] = JSON.stringify(x);
            else row[key] = x;
          }
          if (date(item)) {
            row['Recorded date'] = new Date(date(item)).toLocaleDateString();
            row['Recorded time'] = new Date(date(item)).toLocaleTimeString();
            row['Time zone'] = item.timeZone || 'Not recorded (UTC timestamp available)';
          } else row['Recorded time'] = 'Not recorded';
          return row;
        });
        output.push({ path, title, rows });
      } else if (v && typeof v === 'object') {
        const scalars = [];
        for (const [key, item] of Object.entries(v)) {
          if (item && typeof item === 'object') visit(item, path ? path + '.' + key : key, parent);
          else scalars.push({ field: key, value: item });
        }
        if (scalars.length) output.push({ path, title, rows: scalars });
      }
    }
    visit(value, '');
    // Put the user's main records before supporting configuration.
    output.sort((a, b) => {
      const keys = Object.keys(names), ai = keys.indexOf(a.path), bi = keys.indexOf(b.path);
      return (ai < 0 ? 100 : ai) - (bi < 0 ? 100 : bi);
    });
    const merged = new Map();
    for (const group of output) {
      if (merged.has(group.path)) merged.get(group.path).rows.push(...group.rows);
      else merged.set(group.path, group);
    }
    return [...merged.values()];
  }
  function media(value) {
    const files = [], byURL = new Map();
    function add(url, path, info = {}) {
      if (byURL.has(url)) { byURL.get(url).references.push(path); return; }
      const type = info.type || /^data:([^;,]+)/.exec(url)?.[1] || 'application/octet-stream';
      const ext = ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/svg+xml': 'svg', 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm', 'audio/webm': 'webm', 'audio/ogg': 'ogg' })[type] || 'bin';
      const name = (info.name || path.replace(/[^a-z0-9_-]/gi, '-') + '.' + ext).replace(/[^a-z0-9._-]/gi, '_').replace(/\.{2,}/g, '_').slice(-120);
      const file = { file: `media/${String(files.length + 1).padStart(4, '0')}-${name}`, url, type, size: info.size || '', uploadedAt: info.uploadedAt || '', references: [path] };
      files.push(file); byURL.set(url, file);
    }
    function walk(v, path) {
      if (isMedia(v)) { add(v.url, path, v); return; }
      if (typeof v === 'string' && (/^data:(image|video|audio)\//.test(v) || (/^(https?:\/\/)/.test(v) && /\.(photos\.\d+|audio|photo|customLogo)$/.test(path)))) add(v, path);
      else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, path ? path + '.' + k : k);
    }
    walk(value, '');
    return files;
  }
  function printable(value) {
    if (value == null) return '';
    return String(value).replace(/data:(?:image|video|audio)\/[^\s"']+/g, '[Embedded attachment — see media folder]');
  }
  const byId = new Map();
  function index(value) {
    byId.clear();
    function walk(v) {
      if (!v || typeof v !== 'object') return;
      if (v.id) byId.set(v.id, v);
      for (const item of Object.values(v)) if (item && typeof item === 'object') walk(item);
    }
    walk(value);
  }
  root.MoncyRecords = { timestamp, date, find, groups, media, printable, index, byId };
})(typeof window === 'undefined' ? globalThis : window);

