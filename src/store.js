// Your agency, clients, their accounts, posts and images, kept in one JSON file (or in memory,
// for the demo). Images themselves are kept as files next to it.

export class InputError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

export const defaultSettings = () => ({ agency: 'Your agency', tz: 'America/Toronto', approvalDefault: true });

export class Store {
  constructor({ now = () => Date.now(), persist = null } = {}) {
    this.now = now;
    this.persist = persist;
    const saved = persist?.load() ?? null;
    this.data = { version: 1, settings: defaultSettings(), clients: [], posts: [], media: [], logs: [], ...(saved ?? {}) };
  }
  save() { this.persist?.save(this.data); }
  iso() { return new Date(this.now()).toISOString(); }
  get settings() { return this.data.settings; }
  find(kind, id, what) { const x = this.data[kind].find((y) => y.id === id); if (!x) throw new InputError(`That ${what} isn't here any more.`, 404); return x; }
  client(id) { return this.find('clients', id, 'client'); }
  post(id) { return this.find('posts', id, 'post'); }
  log(level, text) {
    this.data.logs.unshift({ at: this.iso(), level, text: String(text).slice(0, 500) });
    if (this.data.logs.length > 500) this.data.logs.length = 500;
    this.save();
  }
}

/** Keeps the store in clocktower.json in a folder, and images in its media folder. Writes are gathered for a second. */
export async function fileStore(dir, opts = {}) {
  const fs = await import('node:fs');
  const path = await import('node:path');
  fs.mkdirSync(path.join(dir, 'media'), { recursive: true });
  const file = path.join(dir, 'clocktower.json');
  let timer = null, latest = null;
  const flush = () => { if (!latest) return; const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(latest), { mode: 0o600 }); fs.renameSync(tmp, file); latest = null; clearTimeout(timer); timer = null; };
  const store = new Store({ ...opts, persist: {
    load: () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } },
    save: (d) => { latest = d; if (!timer) { timer = setTimeout(flush, 1000); timer.unref?.(); } },
  } });
  store.flush = flush;
  store.files = {
    put: (name, bytes) => fs.writeFileSync(path.join(dir, 'media', name), bytes, { mode: 0o600 }),
    get: (name) => { const p = path.join(dir, 'media', name); return /^[\w-]+\.(jpg|png)$/.test(name) && fs.existsSync(p) ? fs.readFileSync(p) : null; },
    remove: (name) => { try { fs.unlinkSync(path.join(dir, 'media', name)); } catch { /* gone already */ } },
  };
  return store;
}

/** Images kept in memory, for the demo. */
export function memoryFiles() {
  const m = new Map();
  return { put: (n, b) => m.set(n, b), get: (n) => m.get(n) ?? null, remove: (n) => m.delete(n) };
}
