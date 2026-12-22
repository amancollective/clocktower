// Made from src/ by scripts/build.mjs. Don't edit this copy; run "npm run build".
(function () {
'use strict';
var mods = {};
mods["crypto"] = (function () {
// Random ids, hashes, and sealing the Meta access tokens, with WebCrypto, so the same
// code runs in Node and in the browser demo.
const subtle = () => globalThis.crypto.subtle;
const enc = new TextEncoder();
const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

const ABC = 'abcdefghijklmnopqrstuvwxyz0123456789';
/** A random id such as acc_k3j9x2m1q8w4. */
function newId(prefix, n = 12) {
  const a = new Uint8Array(n);
  globalThis.crypto.getRandomValues(a);
  return prefix + Array.from(a, (b) => ABC[b % 36]).join('');
}
/** A long random secret, as URL-safe base64. */
function newSecret(n = 32) {
  const a = new Uint8Array(n);
  globalThis.crypto.getRandomValues(a);
  let s = '';
  for (const b of a) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256Hex(text) { return hex(await subtle().digest('SHA-256', enc.encode(String(text)))); }

async function hmacHex(secret, text) {
  const key = await subtle().importKey('raw', enc.encode(String(secret)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await subtle().sign('HMAC', key, enc.encode(String(text))));
}

const b64 = (u8) => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Seals and opens account secrets (the Meta access token) with AES-256-GCM. */
async function sealer(secret) {
  const raw = await subtle().digest('SHA-256', enc.encode(`clocktower-tokens:${secret}`));
  const key = await subtle().importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  return {
    async seal(obj) {
      const iv = new Uint8Array(12);
      globalThis.crypto.getRandomValues(iv);
      const ct = await subtle().encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj)));
      return `v1.${b64(iv)}.${b64(new Uint8Array(ct))}`;
    },
    async open(sealed) {
      const [v, iv, ct] = String(sealed ?? '').split('.');
      if (v !== 'v1') throw new Error('This token is in a format Clocktower doesn\'t know.');
      try {
        const pt = await subtle().decrypt({ name: 'AES-GCM', iv: unb64(iv) }, key, unb64(ct));
        return JSON.parse(new TextDecoder().decode(pt));
      } catch { throw new Error('Clocktower couldn\'t open a saved token. Was CLOCKTOWER_SECRET changed?'); }
    },
  };
}

return { newId, newSecret, sha256Hex, hmacHex, sealer };
})();
mods["http"] = (function () {
// JSON over HTTP for Meta: waits and tries again when a platform
// says to slow down, and turns errors into plain words.

class SourceError extends Error {
  constructor(message, { status = 502, code = 'SOURCE', retryable = false } = {}) { super(message); this.status = status; this.code = code; this.retryable = retryable; }
}

async function request(f, url, { method = 'GET', headers = {}, body, label = 'The platform', tries = 3, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), explain = () => '', raw = false } = {}) {
  for (let i = 0; ; i++) {
    let res;
    try { res = await f(url, { method, headers, body }); } catch (e) {
      if (i < tries - 1) { await sleep(1000 * (i + 1)); continue; }
      throw new SourceError(`Couldn't reach ${label}: ${e.message}`, { code: 'NETWORK', retryable: true });
    }
    if ((res.status === 429 || res.status === 503) && i < tries - 1) {
      await sleep(Math.min(Number(res.headers.get('retry-after')) || 2 ** i * 2, 60) * 1000);
      continue;
    }
    const text = await res.text();
    if (raw && res.ok) return text;
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (res.ok) return data;
    const err = Array.isArray(data) ? data[0]?.error : data?.error;
    const msg = (typeof err === 'string' ? err : err?.message) ?? data?.error_description ?? '';
    const own = explain(res.status, data, msg);
    if (own) throw new SourceError(own, { status: res.status === 401 ? 401 : 502, code: res.status === 401 ? 'AUTH' : 'SOURCE' });
    if (res.status === 401) throw new SourceError(`${label} didn't accept the sign-in. Connect it again under Connections.`, { status: 401, code: 'AUTH' });
    throw new SourceError(`${label} said: ${res.status}${msg ? ` ${msg}` : ''}`, { retryable: res.status >= 500 });
  }
}

return { SourceError, request };
})();
mods["store"] = (function () {
// Your agency, clients, their accounts, posts and images, kept in one JSON file (or in memory,
// for the demo). Images themselves are kept as files next to it.

class InputError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const defaultSettings = () => ({ agency: 'Your agency', tz: 'America/Toronto', approvalDefault: true });

class Store {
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
async function fileStore(dir, opts = {}) {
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
function memoryFiles() {
  const m = new Map();
  return { put: (n, b) => m.set(n, b), get: (n) => m.get(n) ?? null, remove: (n) => m.delete(n) };
}

return { InputError, defaultSettings, Store, fileStore, memoryFiles };
})();
mods["when"] = (function () {
// Dates and times in your agency's time zone.

const fmts = new Map();
function fmt(tz) {
  if (!fmts.has(tz)) fmts.set(tz, new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' }));
  return fmts.get(tz);
}
function validZone(tz) { try { fmt(tz); return true; } catch { return false; } }
/** The wall clock in a time zone. */
function local(ms, tz) {
  const p = Object.fromEntries(fmt(tz).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, hour: +p.hour, minute: +p.minute, weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) };
}
/** The moment a wall-clock date and time happens in a time zone. */
function at(date, time, tz) {
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  const want = Date.UTC(y, mo - 1, d, h, mi);
  let guess = want;
  for (let i = 0; i < 3; i++) {
    const l = local(guess, tz);
    const [ly, lm, ld] = l.date.split('-').map(Number);
    const [lh, lmi] = l.time.split(':').map(Number);
    guess += want - Date.UTC(ly, lm - 1, ld, lh, lmi);
  }
  return guess;
}
const addDays = (date, n) => { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/** The Monday of the week a date is in. */
function monday(date) { const wd = new Date(`${date}T12:00:00Z`).getUTCDay(); return addDays(date, wd === 0 ? -6 : 1 - wd); }
/** "Tue 8:00 AM" in a time zone. */
function label(ms, tz, { long = false } = {}) {
  const o = long ? { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: tz } : { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: tz };
  return new Intl.DateTimeFormat('en-US', o).format(new Date(ms)).replace(',', '');
}

return { validZone, local, at, addDays, monday, label };
})();
mods["csv"] = (function () {
// Reading a CSV of equipment.

/** Rows from CSV text, as objects keyed by the header row (lower case). Handles quotes. */
function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  const s = String(text ?? '').replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',' || c === ';' || c === '\t') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const data = rows.filter((r) => r.some((x) => x.trim()));
  if (!data.length) return [];
  const head = data[0].map((h) => h.trim().toLowerCase().replace(/[\s-]+/g, '_'));
  return data.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
}

return { parseCsv };
})();
mods["publish"] = (function () {
// Publishing to Facebook Pages and Instagram business accounts through Meta's Graph API.
// Other platforms are published by hand: Clocktower tells you when a post is due and gives
// you the words and the image, and you mark it as posted.
const { request, SourceError } = mods["http"];

const GRAPH_VERSION = 'v25.0';
const G = `https://graph.facebook.com/${GRAPH_VERSION}`;
const PLATFORMS = {
  facebook: { name: 'Facebook', api: true, max: 63206 },
  instagram: { name: 'Instagram', api: true, max: 2200, needsImage: true },
  linkedin: { name: 'LinkedIn', max: 3000 },
  tiktok: { name: 'TikTok', max: 2200 },
  x: { name: 'X', max: 280 },
  threads: { name: 'Threads', max: 500 },
  pinterest: { name: 'Pinterest', max: 500, needsImage: true },
};

function explain(status, data) {
  const e = data?.error;
  if (!e) return '';
  if (e.code === 190) return 'Meta didn\'t accept the access token. It may have expired or been revoked. Connect this account again.';
  if (e.code === 10 || e.code === 200) return `Meta says this needs a permission the token doesn't have (${e.message}).`;
  if (e.code === 9004 || e.code === 36000 || /image/i.test(e.message ?? '')) return `Meta couldn't use the image: ${e.message}. Instagram needs a JPEG that Meta can download from your Clocktower address.`;
  if (e.code === 4 || e.code === 17 || e.code === 32 || e.code === 613) return 'Meta says to slow down. Try again in a few minutes.';
  return `Meta said: ${e.message}`;
}
function client(f, token) {
  const call = (method, path, params = {}) => {
    const q = new URLSearchParams({ ...params, access_token: token });
    const url = method === 'GET' ? `${G}/${path}?${q}` : `${G}/${path}`;
    return request(f, url, { method, headers: method === 'GET' ? {} : { 'Content-Type': 'application/x-www-form-urlencoded' }, body: method === 'GET' ? undefined : q.toString(), label: 'Meta', explain, tries: method === 'GET' ? 3 : 1 });
  };
  return { get: (p, q) => call('GET', p, q), post: (p, q) => call('POST', p, q) };
}

/** The Page a token reaches, and the Instagram business account linked to it, if any. */
async function checkPage(f, token, pageId) {
  const page = await client(f, token).get(pageId, { fields: 'id,name,instagram_business_account{id,username}' });
  if (!page?.id) throw new SourceError('Meta didn\'t return that Page. Check the Page ID.');
  const ig = page.instagram_business_account;
  return { page: { id: page.id, name: page.name }, instagram: ig ? { id: ig.id, username: ig.username } : null };
}

/** One post to a Facebook Page: a photo with a caption, or text with an optional link. Returns the post's ID. */
async function toFacebook(f, token, pageId, { text, link, imageUrl }) {
  const c = client(f, token);
  if (imageUrl) {
    const r = await c.post(`${pageId}/photos`, { url: imageUrl, caption: [text, link].filter(Boolean).join('\n\n') });
    return r?.post_id ?? r?.id;
  }
  const r = await c.post(`${pageId}/feed`, { message: text, ...(link ? { link } : {}) });
  return r?.id;
}

/** One post to Instagram: a container with the image and caption, then publishing it. Returns the media ID. */
async function toInstagram(f, token, igId, { text, imageUrl }) {
  if (!imageUrl) throw new SourceError('Instagram needs an image.');
  const c = client(f, token);
  const box = await c.post(`${igId}/media`, { image_url: imageUrl, caption: text });
  if (!box?.id) throw new SourceError('Meta didn\'t make the Instagram post.');
  const r = await c.post(`${igId}/media_publish`, { creation_id: box.id });
  return r?.id;
}

return { GRAPH_VERSION, PLATFORMS, checkPage, toFacebook, toInstagram };
})();
mods["core"] = (function () {
// Clocktower: clients and their accounts, posts in each client's calendar, approval links
// clients use without signing in, publishing at the time, the content library, monthly reports,
// CSV import and the dashboard's routes (shared by the server and the in-browser demo).
const { newId, newSecret, sealer } = mods["crypto"];
const { InputError } = mods["store"];
const { PLATFORMS, checkPage, toFacebook, toInstagram } = mods["publish"];
const { local, at, label, validZone } = mods["when"];
const { parseCsv } = mods["csv"];

const clean = (s, max = 120) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const cleanBlock = (s, max = 5000) => String(s ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);
const STATUSES = { draft: 'Draft', pending: 'Waiting for approval', changes: 'Changes asked', approved: 'Approved', due: 'Post by hand', published: 'Published', failed: 'Didn\'t publish', missed: 'Not approved in time' };
const COLORS = ['#6A2CC9', '#D93D86', '#11805F', '#C26A00', '#2C6BC9', '#B0306A', '#2F7A88', '#7A5C00'];
const MAX_IMAGE = 5 * 1024 * 1024;

class Clocktower {
  constructor({ store, files, now = () => Date.now(), log = () => {}, publicUrl = '', fetch: f = globalThis.fetch, demo = false }) {
    Object.assign(this, { store, files, now, logger: log, publicUrl: publicUrl.replace(/\/$/, ''), fetch: f, demo });
  }
  static async create(opts) { const c = new Clocktower(opts); c.box = await sealer(opts.secret); return c; }
  get settings() { return this.store.settings; }
  get data() { return this.store.data; }
  get tz() { return this.settings.tz; }
  log(level, text) { this.store.log(level, text); this.logger(level, text); }

  /* ------------------------------------------------------------ settings and clients */
  saveSettings(b) {
    const s = this.settings;
    if ('agency' in b) s.agency = clean(b.agency, 80) || 'Your agency';
    if ('tz' in b) { if (!validZone(b.tz)) throw new InputError(`"${b.tz}" isn't a time zone. Use one like America/Toronto or Europe/London.`); s.tz = b.tz; }
    if ('approvalDefault' in b) s.approvalDefault = Boolean(b.approvalDefault);
    this.store.save();
  }
  saveClient(id, b) {
    const c = id ? this.store.client(id) : { id: newId('cl_'), accounts: [], snippets: [], approvalKey: newSecret(18), reportKey: newSecret(18), needsApproval: this.settings.approvalDefault, allowEdits: false, color: COLORS[this.data.clients.length % COLORS.length], createdAt: this.store.iso() };
    if ('name' in b || !id) { c.name = clean(b.name, 80); if (!c.name) throw new InputError('Give the client a name.'); }
    if ('contact' in b) c.contact = clean(b.contact, 80);
    if ('needsApproval' in b) c.needsApproval = Boolean(b.needsApproval);
    if ('allowEdits' in b) c.allowEdits = Boolean(b.allowEdits);
    if (b.color && /^#[0-9A-Fa-f]{6}$/.test(b.color)) c.color = b.color;
    if (!id) { this.data.clients.push(c); this.log('ok', `Added ${c.name}.`); }
    this.store.save();
    return c;
  }
  removeClient(id) {
    const c = this.store.client(id);
    for (const m of this.data.media.filter((x) => x.client === id)) this.files.remove(m.file);
    this.data.media = this.data.media.filter((x) => x.client !== id);
    this.data.posts = this.data.posts.filter((p) => p.client !== id);
    this.data.clients = this.data.clients.filter((x) => x !== c);
    this.log('ok', `Removed ${c.name}, with their posts and images.`);
    this.store.save();
  }
  newLink(id, which) { const c = this.store.client(id); c[which === 'report' ? 'reportKey' : 'approvalKey'] = newSecret(18); this.store.save(); }
  /** An account a client posts to. Facebook and Instagram connect with a Page access token; the rest are posted by hand. */
  async addAccount(clientId, b) {
    const c = this.store.client(clientId);
    const platform = String(b.platform ?? '');
    if (!PLATFORMS[platform]) throw new InputError('Choose a platform.');
    if (b.token && ['facebook', 'instagram'].includes(platform)) {
      const pageId = clean(b.pageId, 40);
      if (!/^\d{5,25}$/.test(pageId)) throw new InputError('Write the Facebook Page ID, a long number from the Page\'s About section.');
      let who;
      try { who = this.demo ? { page: { id: pageId, name: clean(b.name, 80) || 'Page' }, instagram: { id: '178' + pageId.slice(-12), username: clean(b.name, 80).toLowerCase().replace(/\W+/g, '') } } : await checkPage(this.fetch, String(b.token).trim(), pageId); } catch (e) { throw new InputError(e.message, 502); }
      const token = await this.box.seal({ v: String(b.token).trim() });
      const added = [];
      if (platform === 'facebook' || b.both) added.push({ id: newId('ac_'), platform: 'facebook', name: who.page.name, mode: 'api', pageId: who.page.id, token });
      if (platform === 'instagram' || b.both) {
        if (!who.instagram) throw new InputError('No Instagram business account is linked to that Page. Link it in Meta Business Settings, or add Instagram to be posted by hand.');
        added.push({ id: newId('ac_'), platform: 'instagram', name: `@${who.instagram.username}`, mode: 'api', pageId: who.page.id, igId: who.instagram.id, token });
      }
      c.accounts.push(...added);
      this.store.save();
      return added;
    }
    const name = clean(b.name, 80);
    if (!name) throw new InputError('Write the account\'s name or handle.');
    const a = { id: newId('ac_'), platform, name, mode: 'manual' };
    c.accounts.push(a);
    this.store.save();
    return [a];
  }
  removeAccount(clientId, accountId) {
    const c = this.store.client(clientId);
    c.accounts = c.accounts.filter((a) => a.id !== accountId);
    for (const p of this.data.posts.filter((x) => x.client === clientId)) p.targets = p.targets.filter((t) => t !== accountId);
    this.store.save();
  }
  saveSnippets(clientId, list) {
    const c = this.store.client(clientId);
    c.snippets = (list ?? []).slice(0, 100).map((x) => ({ id: x.id || newId('sn_'), title: clean(x.title, 60), text: cleanBlock(x.text, 2200) })).filter((x) => x.title && x.text);
    this.store.save();
  }

  /* ------------------------------------------------------------ images */
  /** An image for a client's library, from a data: URL. JPEG and PNG only, up to 5 MB. */
  addImage(clientId, b) {
    this.store.client(clientId);
    const m = String(b.data ?? '').match(/^data:image\/(jpeg|png);base64,([A-Za-z0-9+/=]+)$/);
    if (!m) throw new InputError('Add a JPEG or PNG image. Instagram only takes JPEG.');
    const bytes = base64Bytes(m[2]);
    if (bytes.length > MAX_IMAGE) throw new InputError('That image is over 5 MB. Make it smaller first.');
    const type = m[1] === 'jpeg' ? 'jpg' : 'png';
    if (type === 'jpg' ? !(bytes[0] === 0xff && bytes[1] === 0xd8) : !(bytes[0] === 0x89 && bytes[1] === 0x50)) throw new InputError('That file isn\'t the image it says it is.');
    const id = newId('im_', 16);
    const file = `${id}.${type}`;
    this.files.put(file, bytes);
    const im = { id, client: clientId, file, name: clean(b.name, 80) || 'Image', type, size: bytes.length, at: this.store.iso() };
    this.data.media.push(im);
    this.store.save();
    return im;
  }
  removeImage(id) {
    const im = this.data.media.find((x) => x.id === id);
    if (!im) throw new InputError('That image isn\'t here any more.', 404);
    if (this.data.posts.some((p) => p.image === id && !['published'].includes(p.status))) throw new InputError('A post that hasn\'t gone out yet uses this image. Change the post first.');
    this.files.remove(im.file);
    this.data.media = this.data.media.filter((x) => x !== im);
    this.store.save();
  }
  imageUrl(id) { const im = this.data.media.find((x) => x.id === id); return im && this.publicUrl ? `${this.publicUrl}/m/${im.file}` : null; }

  /* ------------------------------------------------------------ posts */
  savePost(id, b, { by = 'you' } = {}) {
    const p = id ? this.store.post(id) : { id: newId('po_'), comments: [], history: [], results: {}, status: 'draft', createdAt: this.store.iso() };
    if (id && ['published', 'due'].includes(p.status)) throw new InputError('This post has gone out already, so it can\'t be changed.');
    const clientId = b.client ?? p.client;
    const c = this.store.client(clientId);
    p.client = c.id;
    if ('text' in b || !id) p.text = cleanBlock(b.text, 63206);
    if ('link' in b) { const l = clean(b.link, 500); if (l && !/^https?:\/\//i.test(l)) throw new InputError('Write the link with https:// at the start.'); p.link = l; }
    if ('image' in b) { if (b.image && !this.data.media.some((x) => x.id === b.image && x.client === c.id)) throw new InputError('Choose an image from this client\'s library.'); p.image = b.image || null; }
    if ('targets' in b || !id) p.targets = (b.targets ?? []).filter((t) => c.accounts.some((a) => a.id === t));
    if ('date' in b || 'time' in b || !id) {
      const date = String(b.date ?? local(p.at, this.tz).date), time = String(b.time ?? local(p.at, this.tz).time);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new InputError('Choose a date and a time.');
      p.at = at(date, time, this.tz);
    }
    if (!p.text && !p.image) throw new InputError('Write the post, or add an image.');
    if (!p.targets.length) throw new InputError('Choose at least one account to post to.');
    const problems = this.problems(p);
    if (problems.length) throw new InputError(problems[0]);
    const changed = Boolean(id);
    if (changed && ['approved', 'missed', 'failed'].includes(p.status) && by === 'you') { p.status = c.needsApproval ? 'draft' : 'approved'; p.approvedAt = null; }
    if (!id) { p.status = c.needsApproval ? 'draft' : 'approved'; this.data.posts.push(p); }
    p.history.push({ at: this.store.iso(), what: id ? `Changed by ${by}.` : 'Written.' });
    this.store.save();
    return p;
  }
  /** What stops a post from going out on its accounts. */
  problems(p) {
    const c = this.store.client(p.client);
    const out = [];
    for (const t of p.targets) {
      const a = c.accounts.find((x) => x.id === t);
      if (!a) continue;
      const P = PLATFORMS[a.platform];
      if (P.needsImage && !p.image) out.push(`${P.name} needs an image.`);
      const len = [...(p.text ?? '')].length + (p.link && a.platform !== 'facebook' ? p.link.length + 2 : 0);
      if (len > P.max) out.push(`${P.name} takes up to ${P.max.toLocaleString('en-US')} characters, and this is ${len.toLocaleString('en-US')}.`);
    }
    return out;
  }
  removePost(id) {
    const p = this.store.post(id);
    this.data.posts = this.data.posts.filter((x) => x !== p);
    this.store.save();
  }
  /** Sends a client's drafts for approval. Their approval link then shows them. */
  sendForApproval(clientId, ids = null) {
    const c = this.store.client(clientId);
    const list = this.data.posts.filter((p) => p.client === c.id && ['draft', 'changes'].includes(p.status) && p.at > this.now() && (!ids || ids.includes(p.id)));
    for (const p of list) { p.status = 'pending'; p.sentAt = this.store.iso(); p.history.push({ at: this.store.iso(), what: 'Sent for approval.' }); }
    this.store.save();
    return list.length;
  }
  approveByYou(id) { const p = this.store.post(id); if (['published', 'due'].includes(p.status)) throw new InputError('This post has gone out already.'); p.status = 'approved'; p.approvedAt = this.store.iso(); p.approvedBy = 'you'; p.history.push({ at: this.store.iso(), what: 'Approved by you.' }); this.store.save(); }
  comment(id, text, by) {
    const p = this.store.post(id);
    const t = cleanBlock(text, 2000);
    if (!t) throw new InputError('Write the comment.');
    p.comments.push({ at: this.store.iso(), by, text: t });
    this.store.save();
  }

  /* ------------------------------------------------------------ the client's approval link */
  clientByKey(key, which = 'approval') {
    const c = this.data.clients.find((x) => x[which === 'report' ? 'reportKey' : 'approvalKey'] === key);
    if (!key || !c) throw new InputError('This link isn\'t working any more. Ask your agency for a new one.', 404);
    return c;
  }
  forApproval(key) {
    const c = this.clientByKey(key);
    const posts = this.data.posts.filter((p) => p.client === c.id && ['pending', 'changes'].includes(p.status) && p.at > this.now()).sort((a, b) => a.at - b.at);
    const soon = this.data.posts.filter((p) => p.client === c.id && p.status === 'approved' && p.at > this.now()).sort((a, b) => a.at - b.at);
    return { client: c, agency: this.settings.agency, posts: posts.map((p) => this.view(p)), approved: soon.map((p) => this.view(p)) };
  }
  /** What a client does from their link: approve, ask for changes, or edit and approve when you allow it. */
  clientAct(key, postId, b) {
    const c = this.clientByKey(key);
    const p = this.data.posts.find((x) => x.id === postId && x.client === c.id);
    if (!p || !['pending', 'changes'].includes(p.status)) throw new InputError('This post isn\'t waiting for approval any more.', 409);
    if (p.at <= this.now()) throw new InputError('This post\'s time has passed.', 409);
    const who = clean(b.name, 60) || c.contact || c.name;
    if (b.action === 'approve') {
      if (c.allowEdits && typeof b.text === 'string' && cleanBlock(b.text, 63206) !== p.text) {
        const before = p.text;
        p.text = cleanBlock(b.text, 63206);
        const problems = this.problems(p);
        if (problems.length) { p.text = before; throw new InputError(problems[0]); }
        p.history.push({ at: this.store.iso(), what: `Edited by ${who}.` });
      }
      p.status = 'approved';
      Object.assign(p, { approvedAt: this.store.iso(), approvedBy: who });
      p.history.push({ at: this.store.iso(), what: `Approved by ${who}.` });
      this.log('ok', `${c.name}: ${who} approved "${short(p.text)}".`);
    } else if (b.action === 'changes') {
      const t = cleanBlock(b.comment, 2000);
      if (!t) throw new InputError('Write what you\'d like changed.');
      p.comments.push({ at: this.store.iso(), by: who, client: true, text: t });
      p.status = 'changes';
      p.history.push({ at: this.store.iso(), what: `Changes asked by ${who}.` });
      this.log('ok', `${c.name}: ${who} asked for changes to "${short(p.text)}".`);
    } else throw new InputError('Approve it, or say what to change.');
    this.store.save();
    return p;
  }

  /* ------------------------------------------------------------ publishing */
  /** Every minute: posts whose time has come go out if approved, and are held if not. */
  async tick() {
    const r = { published: 0, failed: 0, due: 0, missed: 0 };
    for (const p of this.data.posts.filter((x) => x.at <= this.now())) {
      if (['draft', 'pending', 'changes'].includes(p.status)) {
        p.status = 'missed';
        p.history.push({ at: this.store.iso(), what: 'Its time came before it was approved, so it wasn\'t published.' });
        this.log('warn', `${this.store.client(p.client).name}: "${short(p.text)}" wasn't approved in time, so it wasn't published.`);
        r.missed++;
        continue;
      }
      if (p.status === 'approved') { await this.publish(p, r); }
    }
    this.store.save();
    return r;
  }
  async publish(p, r = {}) {
    const c = this.store.client(p.client);
    const imageUrl = p.image ? this.imageUrl(p.image) : null;
    for (const t of p.targets) {
      if (p.results[t]?.status === 'published' || p.results[t]?.status === 'posted') continue;
      const a = c.accounts.find((x) => x.id === t);
      if (!a) continue;
      if (a.mode !== 'api') { p.results[t] = { status: 'due', at: this.store.iso() }; continue; }
      if (this.demo) { p.results[t] = { status: 'published', at: this.store.iso(), id: `demo_${newId('', 8)}` }; continue; }
      try {
        const token = (await this.box.open(a.token)).v;
        if (p.image && !imageUrl) throw new Error('Set CLOCKTOWER_PUBLIC_URL, so Meta can download the image from your Clocktower.');
        const id = a.platform === 'facebook' ? await toFacebook(this.fetch, token, a.pageId, { text: p.text, link: p.link, imageUrl }) : await toInstagram(this.fetch, token, a.igId, { text: [p.text, p.link].filter(Boolean).join('\n\n'), imageUrl });
        p.results[t] = { status: 'published', at: this.store.iso(), id };
      } catch (e) {
        p.results[t] = { status: 'failed', at: this.store.iso(), error: e.message };
        this.log('warn', `${c.name}: couldn't post to ${PLATFORMS[a.platform].name} (${a.name}): ${e.message}`);
      }
    }
    const res = p.targets.map((t) => p.results[t]?.status);
    p.status = res.includes('failed') ? 'failed' : res.includes('due') ? 'due' : 'published';
    if (p.status === 'published') { p.publishedAt = this.store.iso(); r.published = (r.published ?? 0) + 1; this.log('ok', `${c.name}: published "${short(p.text)}".`); }
    if (p.status === 'failed') r.failed = (r.failed ?? 0) + 1;
    if (p.status === 'due') r.due = (r.due ?? 0) + 1;
    p.history.push({ at: this.store.iso(), what: STATUSES[p.status] + '.' });
  }
  /** You posted it by hand on one account (or all that were due). */
  markPosted(id, accountId) {
    const p = this.store.post(id);
    for (const t of p.targets) if (p.results[t]?.status === 'due' && (!accountId || t === accountId)) p.results[t] = { status: 'posted', at: this.store.iso() };
    const res = p.targets.map((t) => p.results[t]?.status);
    if (!res.includes('due')) { p.status = res.includes('failed') ? 'failed' : 'published'; if (p.status === 'published') p.publishedAt = this.store.iso(); }
    this.store.save();
  }
  /** Tries the accounts that failed again, now. */
  async retry(id) {
    const p = this.store.post(id);
    if (p.status !== 'failed') throw new InputError('Only a post that didn\'t publish can be tried again.');
    for (const t of p.targets) if (p.results[t]?.status === 'failed') delete p.results[t];
    p.status = 'approved';
    await this.publish(p);
    this.store.save();
    return p;
  }

  /* ------------------------------------------------------------ import and reports */
  /** Posts from a CSV with the columns date, time, platforms, text, link and image (an image's name in the library). They come in as drafts. */
  importCsv(clientId, text) {
    const c = this.store.client(clientId);
    const rows = parseCsv(text);
    if (!rows.length) throw new InputError('The file has no rows under its header.');
    const r = { added: 0, skipped: [] };
    rows.forEach((row, i) => {
      try {
        const names = String(row.platforms ?? row.platform ?? row.network ?? '').toLowerCase().split(/[,;|/]+/).map((x) => x.trim()).filter(Boolean);
        const targets = c.accounts.filter((a) => names.some((n) => n === a.platform || n === PLATFORMS[a.platform].name.toLowerCase() || (n === 'twitter' && a.platform === 'x'))).map((a) => a.id);
        let date = String(row.date ?? '').trim(), time = String(row.time ?? '').trim();
        const both = date.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}:\d{2})/);
        if (both) { date = both[1]; time = both[2]; }
        if (/^\d:\d{2}$/.test(time)) time = `0${time}`;
        const imageName = String(row.image ?? '').trim().toLowerCase();
        const im = imageName ? this.data.media.find((m) => m.client === c.id && m.name.toLowerCase() === imageName) : null;
        if (imageName && !im) throw new InputError(`There's no image called "${String(row.image).trim()}" in ${c.name}'s library.`);
        this.savePost(null, { client: c.id, date, time, text: row.text ?? row.message ?? row.caption ?? '', link: row.link ?? row.url ?? '', targets, image: im ? im.id : null });
        r.added++;
      } catch (e) { r.skipped.push(`Row ${i + 2}: ${e.message}`); }
    });
    this.log('ok', `${c.name}: imported ${r.added} posts${r.skipped.length ? `, skipped ${r.skipped.length}` : ''}.`);
    return r;
  }
  /** A month's report for a client: what went out, approvals, and where. month is YYYY-MM. */
  report(clientId, month) {
    const c = this.store.client(clientId);
    const m = month || local(this.now(), this.tz).date.slice(0, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) throw new InputError('Choose a month.');
    const inMonth = this.data.posts.filter((p) => p.client === c.id && local(p.at, this.tz).date.startsWith(m) && p.at <= this.now()).sort((a, b) => a.at - b.at);
    const out = inMonth.filter((p) => ['published', 'due', 'failed'].includes(p.status) || Object.values(p.results).some((x) => ['published', 'posted'].includes(x.status)));
    const approved = inMonth.filter((p) => p.approvedAt);
    const byPlatform = {};
    for (const p of out) for (const t of p.targets) { const a = c.accounts.find((x) => x.id === t); const st = p.results[t]?.status; if (a && ['published', 'posted'].includes(st)) byPlatform[PLATFORMS[a.platform].name] = (byPlatform[PLATFORMS[a.platform].name] ?? 0) + 1; }
    return {
      client: c.name, agency: this.settings.agency, month: m, monthLabel: new Date(`${m}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
      published: out.filter((p) => p.status === 'published').length, approved: approved.length, onTime: approved.filter((p) => Date.parse(p.approvedAt) <= p.at).length, missed: inMonth.filter((p) => p.status === 'missed').length,
      byPlatform, posts: out.map((p) => ({ when: label(p.at, this.tz, { long: true }), text: p.text, accounts: p.targets.map((t) => { const a = c.accounts.find((x) => x.id === t); return a ? `${PLATFORMS[a.platform].name} ${a.name}` : ''; }).filter(Boolean), status: STATUSES[p.status] })),
    };
  }

  /* ------------------------------------------------------------ state */
  view(p) {
    const c = this.store.client(p.client);
    const im = p.image ? this.data.media.find((x) => x.id === p.image) : null;
    return { ...p, when: label(p.at, this.tz, { long: true }), short: label(p.at, this.tz), date: local(p.at, this.tz).date, time: local(p.at, this.tz).time, imageFile: im?.file ?? null, accounts: p.targets.map((t) => { const a = c.accounts.find((x) => x.id === t); return a ? { id: a.id, platform: a.platform, name: a.name, mode: a.mode, result: p.results[t] ?? null } : null; }).filter(Boolean) };
  }
  state() {
    const today = local(this.now(), this.tz).date;
    return {
      demo: this.demo, settings: this.settings, statuses: STATUSES, platforms: PLATFORMS, today, now: this.now(), publicUrl: this.publicUrl,
      clients: this.data.clients.map((c) => ({ ...c, accounts: c.accounts.map(({ token, ...a }) => a), approvalUrl: `${this.publicUrl}/a/${c.approvalKey}`, reportUrl: `${this.publicUrl}/r/${c.reportKey}`, waiting: this.data.posts.filter((p) => p.client === c.id && p.status === 'pending').length })),
      posts: this.data.posts.slice().sort((a, b) => a.at - b.at).map((p) => this.view(p)),
      media: this.data.media, logs: this.data.logs.slice(0, 200),
    };
  }
}

const short = (t) => { const s = String(t ?? '').replace(/\s+/g, ' '); return s.length > 40 ? `${s.slice(0, 39)}…` : s; };
function base64Bytes(b64) {
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(b64, 'base64'));
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** The dashboard's routes. */
async function dashboard(c, method, path, body = {}) {
  let m;
  const ok = (data, status = 200) => ({ status, data });
  const st = (extra = {}) => ok({ ...c.state(), ...extra });
  try {
    if (path === '/api/state' && method === 'GET') return st();
    if (path === '/api/settings' && method === 'POST') { c.saveSettings(body); return st({ message: 'Saved.' }); }
    if (path === '/api/clients' && method === 'POST') { const x = c.saveClient(null, body); return st({ client: x.id, message: `Added ${x.name}. Connect their accounts next.` }); }
    if ((m = path.match(/^\/api\/clients\/(cl_[a-z0-9]+)$/))) {
      if (method === 'POST') { c.saveClient(m[1], body); return st({ message: 'Saved.' }); }
      if (method === 'DELETE') { c.removeClient(m[1]); return st({ message: 'Removed, with their posts and images.' }); }
    }
    if ((m = path.match(/^\/api\/clients\/(cl_[a-z0-9]+)\/(accounts|snippets|images|import|send|link)$/)) && method === 'POST') {
      if (m[2] === 'accounts') { const a = await c.addAccount(m[1], body); return st({ message: `Added ${a.map((x) => `${PLATFORMS[x.platform].name} ${x.name}`).join(' and ')}.` }); }
      if (m[2] === 'snippets') { c.saveSnippets(m[1], body.snippets); return st({ message: 'Saved.' }); }
      if (m[2] === 'images') { const im = c.addImage(m[1], body); return st({ image: im.id, message: 'Added to the library.' }); }
      if (m[2] === 'import') { const r = c.importCsv(m[1], body.csv); return st({ message: `Imported ${r.added} posts as drafts.${r.skipped.length ? ` Skipped ${r.skipped.length}: ${r.skipped.slice(0, 3).join(' ')}` : ''}` }); }
      if (m[2] === 'send') { const n = c.sendForApproval(m[1], body.posts ?? null); return st({ message: n ? `${n} post${n === 1 ? '' : 's'} sent for approval. Share the approval link with your client.` : 'Nothing to send: there are no upcoming drafts.' }); }
      c.newLink(m[1], body.which); return st({ message: 'Made a new link. The old one no longer works.' });
    }
    if ((m = path.match(/^\/api\/clients\/(cl_[a-z0-9]+)\/accounts\/(ac_[a-z0-9]+)$/)) && method === 'DELETE') { c.removeAccount(m[1], m[2]); return st({ message: 'Removed. Nothing on the platform changed.' }); }
    if ((m = path.match(/^\/api\/clients\/(cl_[a-z0-9]+)\/report$/)) && method === 'POST') return ok({ report: c.report(m[1], body.month) });
    if ((m = path.match(/^\/api\/images\/(im_[a-z0-9]+)$/)) && method === 'DELETE') { c.removeImage(m[1]); return st({ message: 'Removed from the library.' }); }
    if (path === '/api/posts' && method === 'POST') { const p = c.savePost(null, body); return st({ post: p.id, message: p.status === 'approved' ? 'Scheduled.' : 'Saved as a draft. Send it for approval when it\'s ready.' }); }
    if ((m = path.match(/^\/api\/posts\/(po_[a-z0-9]+)$/))) {
      if (method === 'POST') { c.savePost(m[1], body); return st({ message: 'Saved.' }); }
      if (method === 'DELETE') { c.removePost(m[1]); return st({ message: 'Deleted.' }); }
    }
    if ((m = path.match(/^\/api\/posts\/(po_[a-z0-9]+)\/(approve|comment|posted|retry|now)$/)) && method === 'POST') {
      if (m[2] === 'approve') { c.approveByYou(m[1]); return st({ message: 'Approved. It goes out at its time.' }); }
      if (m[2] === 'comment') { c.comment(m[1], body.text, 'you'); return st({ message: 'Added.' }); }
      if (m[2] === 'posted') { c.markPosted(m[1], body.account); return st({ message: 'Marked as posted.' }); }
      if (m[2] === 'retry') { const p = await c.retry(m[1]); return st({ message: p.status === 'published' ? 'Published.' : 'It still didn\'t publish. See the reason under the post.' }); }
      const p = c.store.post(m[1]);
      if (p.status !== 'approved') throw new InputError('Only an approved post can go out now.');
      p.at = c.now(); await c.publish(p); c.store.save(); return st({ message: p.status === 'published' ? 'Published.' : p.status === 'due' ? 'Ready for you to post by hand.' : 'It didn\'t publish. See the reason under the post.' });
    }
    if (path === '/api/tick' && method === 'POST') { const r = await c.tick(); return st({ message: `${r.published} published, ${r.due} to post by hand, ${r.failed} didn't publish, ${r.missed} not approved in time.` }); }
    if ((m = path.match(/^\/api\/demo\/approval\/(cl_[a-z0-9]+)$/)) && c.demo) {
      const cl = c.store.client(m[1]);
      if (method === 'GET') return ok(c.forApproval(cl.approvalKey));
      if (method === 'POST') { c.clientAct(cl.approvalKey, body.post, body); return ok({ ...c.forApproval(cl.approvalKey), message: body.action === 'approve' ? 'Approved. Thank you!' : 'Sent to your agency.' }); }
    }
    return null;
  } catch (e) {
    if (e instanceof InputError) return { status: e.status ?? 400, data: { error: e.message } };
    throw e;
  }
}

return { STATUSES, Clocktower, dashboard };
})();
mods["pages"] = (function () {
// The pages your clients see without signing in: the approval page and the monthly report.
// Plain HTML forms that work without JavaScript.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const nl = (s) => esc(s).replace(/\n/g, '<br>');

function shell(title, inner, foot = '') {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title><link rel="stylesheet" href="/client.css"></head><body><main class="cp">${inner}</main><footer class="cp-foot">${foot}</footer></body></html>`;
}
const chips = (p, platforms) => p.accounts.map((a) => `<span class="chip">${esc(platforms[a.platform].name)} · ${esc(a.name)}</span>`).join(' ');

/** The approval page: the posts waiting for this client's yes. */
function approvalPage(v, platforms, { key, error = '', done = '' } = {}) {
  const c = v.client;
  const card = (p) => `
<article class="card post" id="${esc(p.id)}">
  <p class="when">${esc(p.when)}</p>
  <p>${chips(p, platforms)}</p>
  ${p.imageFile ? `<img src="/m/${esc(p.imageFile)}" alt="The image for this post" class="img">` : ''}
  ${p.comments.length ? `<div class="comments">${p.comments.map((x) => `<p><b>${esc(x.by === 'you' ? v.agency : x.by)}:</b> ${nl(x.text)}</p>`).join('')}</div>` : ''}
  <form method="post" action="/a/${esc(key)}" class="stack">
    <input type="hidden" name="post" value="${esc(p.id)}">
    ${c.allowEdits ? `<label>The post <span class="hint">You can edit it before you approve</span><textarea name="text" rows="5">${esc(p.text)}</textarea></label>` : `<div class="text">${nl(p.text)}</div>${p.link ? `<p class="link">${esc(p.link)}</p>` : ''}`}
    <label>Your name <span class="hint">So ${esc(v.agency)} knows who said yes</span><input name="name" maxlength="60" autocomplete="name"></label>
    <button type="submit" name="action" value="approve">${c.allowEdits ? 'Save and approve' : 'Approve'}</button>
    <details><summary>Ask for changes</summary><label>What would you like changed?<textarea name="comment" rows="3" maxlength="2000"></textarea></label><button type="submit" name="action" value="changes" class="quiet">Send to ${esc(v.agency)}</button></details>
  </form>
</article>`;
  return shell(`Posts for ${c.name} to approve`, `
<header><p class="co">${esc(v.agency)}</p><h1>Posts for ${esc(c.name)}</h1><p class="lede">${v.posts.length ? `${v.posts.length} post${v.posts.length === 1 ? '' : 's'} waiting for your yes. Approved posts go out at their time; nothing goes out without your yes.` : 'Nothing is waiting for you. Thank you!'}</p></header>
${done ? `<p class="ok" role="status">${esc(done)}</p>` : ''}${error ? `<p class="err" role="alert">${esc(error)}</p>` : ''}
${v.posts.map(card).join('')}
${v.approved.length ? `<section class="card"><h2>Approved and coming up</h2><ul>${v.approved.map((p) => `<li><b>${esc(p.short)}</b> ${esc(short(p.text))}</li>`).join('')}</ul></section>` : ''}`, `Sent by ${esc(v.agency)} with Clocktower`);
}

/** The monthly report a client can open from its link. */
function reportPage(r, { key, prev, next }) {
  const plat = Object.entries(r.byPlatform);
  return shell(`${r.client}: ${r.monthLabel}`, `
<header><p class="co">${esc(r.agency)}</p><h1>${esc(r.client)}: ${esc(r.monthLabel)}</h1><p class="nav"><a href="/r/${esc(key)}/${esc(prev)}">Earlier month</a>${next ? ` · <a href="/r/${esc(key)}/${esc(next)}">Later month</a>` : ''}</p></header>
<section class="figs"><div><b>${r.published}</b><span>posts published</span></div><div><b>${r.approved}</b><span>approved</span></div><div><b>${r.onTime}</b><span>approved before their time</span></div>${r.missed ? `<div><b>${r.missed}</b><span>not approved in time, so held back</span></div>` : ''}</section>
${plat.length ? `<section class="card"><h2>Where</h2><ul>${plat.map(([k, n]) => `<li>${esc(k)}: ${n}</li>`).join('')}</ul></section>` : ''}
<section class="card"><h2>Posts</h2>${r.posts.length ? `<ul class="posts">${r.posts.map((p) => `<li><b>${esc(p.when)}</b> · ${esc(p.accounts.join(', '))}<br>${esc(short(p.text, 160))}${p.status !== 'Published' ? ` <span class="st">${esc(p.status)}</span>` : ''}</li>`).join('')}</ul>` : '<p>Nothing went out this month.</p>'}</section>`, `Made by ${esc(r.agency)} with Clocktower`);
}

const notFound = () => shell('Link not working', '<header><h1>This link isn\'t working any more.</h1><p class="lede">Ask your agency for a new one.</p></header>');
const short = (t, n = 70) => { const s = String(t ?? '').replace(/\s+/g, ' '); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

return { approvalPage, reportPage, notFound };
})();
mods["images"] = (function () {
// Small made-up images for the demo, as PNG data. Drawn for this project.
const DEMO_IMAGES = {
  coffee: 'data:image/png;base64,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',
  dental: 'data:image/png;base64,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',
  flower: 'data:image/png;base64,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',
  fitness: 'data:image/png;base64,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',
  studio: 'data:image/png;base64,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',
};

return { DEMO_IMAGES };
})();
mods["sim"] = (function () {
// The demo: a small agency with five clients, a week of posts, approvals done from the link,
// one asking for changes and one that wasn't approved in time. Used by the in-browser demo on
// GitHub Pages, the tests and the screenshots. All made up, and nothing is posted.
const { DEMO_IMAGES } = mods["images"];

const DEMO_NOW = Date.parse('2026-12-16T15:05:00Z'); // a Wednesday, 10:05 in Toronto
const T = (iso) => Date.parse(iso);

async function demoSetup(c, clock) {
  const start = clock.t;
  clock.t = T('2026-11-02T14:00:00Z');
  c.saveSettings({ agency: 'Tidewater Social', tz: 'America/Toronto', approvalDefault: true });
  const add = async (name, contact, accounts, opts = {}) => {
    const cl = c.saveClient(null, { name, contact, ...opts });
    for (const a of accounts) await c.addAccount(cl.id, a);
    return cl;
  };
  const meta = (name, id) => ({ platform: 'facebook', both: true, token: 'EAADEMO', pageId: id, name });
  const harbour = await add('Harbour Coffee', 'Maya', [meta('Harbour Coffee', '104558822013401')]);
  const northwind = await add('Northwind Dental', 'Dr. Ahmed', [meta('Northwind Dental', '104558822013402'), { platform: 'linkedin', name: 'Northwind Dental' }]);
  const bloom = await add('Bloom Florist', 'Priya', [meta('Bloom Florist', '104558822013403'), { platform: 'pinterest', name: 'bloomflorist' }], { allowEdits: true });
  const peak = await add('Peak Fitness', 'Jordan', [meta('Peak Fitness', '104558822013404'), { platform: 'tiktok', name: '@peakfitness' }]);
  const lark = await add('Lark Studio', 'Sam', [{ platform: 'facebook', both: false, token: 'EAADEMO', pageId: '104558822013405', name: 'Lark Studio' }, { platform: 'instagram', both: false, token: 'EAADEMO', pageId: '104558822013405', name: 'larkstudio' }, { platform: 'linkedin', name: 'Lark Studio' }], { needsApproval: false });
  const img = {};
  for (const [cl, k, n] of [[harbour, 'coffee', 'Winter menu'], [northwind, 'dental', 'Smile'], [bloom, 'flower', 'Wreath'], [peak, 'fitness', 'Weights'], [lark, 'studio', 'Camera']]) img[cl.id] = c.addImage(cl.id, { data: DEMO_IMAGES[k], name: n }).id;
  const ids = (cl, platforms) => cl.accounts.filter((a) => platforms.includes(a.platform)).map((a) => a.id);
  const runTo = async (ms) => { while (clock.t < ms) { clock.t = Math.min(ms, clock.t + 6 * 3600e3); await c.tick(); } };
  const post = (cl, date, time, text, platforms, more = {}) => c.savePost(null, { client: cl.id, date, time, text, targets: ids(cl, platforms), image: platforms.includes('instagram') || platforms.includes('pinterest') ? img[cl.id] : null, ...more });
  const approve = (cl, p, who) => c.clientAct(cl.approvalKey, p.id, { action: 'approve', name: who });

  // November, for the reports: written in the first week, approved from the link, published.
  const nov = [];
  for (const [cl, who, list] of [
    [harbour, 'Maya', [['2026-11-09', '09:00', 'Pumpkin spice is back, and so is the oat milk version.'], ['2026-11-16', '09:00', 'Meet Theo, who roasts every bean we pour.'], ['2026-11-23', '09:00', 'Gift cards for the coffee lover on your list.'], ['2026-11-30', '09:00', 'Our winter hours start next week.']]],
    [northwind, 'Dr. Ahmed', [['2026-11-10', '11:30', 'Your teeth cleaning is covered twice a year by most plans.'], ['2026-11-24', '11:30', 'Five habits for a healthier smile this winter.']]],
    [bloom, 'Priya', [['2026-11-12', '16:00', 'Thanksgiving centrepieces, made to order.'], ['2026-11-26', '16:00', 'Wreath season starts now.']]],
    [peak, 'Jordan', [['2026-11-13', '07:00', 'New 6 AM spin class, every weekday.'], ['2026-11-27', '07:00', 'Black Friday: a month free on any new membership.']]],
  ]) for (const [d, t, text] of list) { const p = post(cl, d, t, text, ['facebook', 'instagram']); nov.push([cl, p, who]); }
  c.sendForApproval(harbour.id); c.sendForApproval(northwind.id); c.sendForApproval(bloom.id); c.sendForApproval(peak.id);
  clock.t = T('2026-11-05T19:30:00Z');
  for (const [cl, p, who] of nov) { if (cl === northwind && p.text.startsWith('Five')) continue; approve(cl, p, who); }
  for (const l of [post(lark, '2026-11-18', '10:00', 'A day in the studio, in 30 seconds.', ['instagram', 'linkedin'])]) void l;
  await runTo(T('2026-11-24T12:00:00Z')); // Northwind's second November post is never approved, so it's held back.
  await runTo(T('2026-12-01T00:00:00Z'));
  for (const p of c.data.posts.filter((x) => x.status === 'due')) c.markPosted(p.id);

  // This week: written on Thursday, sent for approval, mostly approved from the link.
  clock.t = T('2026-12-10T20:00:00Z');
  const wk = {
    hMenu: post(harbour, '2026-12-14', '09:00', 'Our winter menu is here: maple oat latte, gingerbread cold brew and a proper hot chocolate.', ['facebook', 'instagram']),
    nWhite: post(northwind, '2026-12-14', '11:30', 'Whitening before the holidays? Book by Friday and the take-home kit is included.', ['facebook', 'instagram', 'linkedin']),
    bWreath: post(bloom, '2026-12-15', '08:00', 'Christmas wreath pre-orders are open. Fresh cedar, pine and eucalyptus, ready from December 19.', ['instagram', 'facebook', 'pinterest']),
    pTime: post(peak, '2026-12-15', '18:30', 'Holiday class timetable: we\'re open every day except December 25.', ['instagram', 'facebook']),
    lTour: post(lark, '2026-12-16', '10:00', 'Step inside the studio: a 30-second tour.', ['instagram']),
    hBarista: post(harbour, '2026-12-16', '12:00', 'Barista of the month: Ines, who makes the best flat white on the harbour.', ['instagram', 'facebook']),
    nMeet: post(northwind, '2026-12-17', '09:30', 'Meet Dr. Ahmed, who joined us this autumn and loves a nervous patient.', ['facebook', 'instagram', 'linkedin']),
    bWeek: post(bloom, '2026-12-17', '16:00', 'Bouquet of the week: white ranunculus and winter berries.', ['instagram', 'facebook']),
    pStory: post(peak, '2026-12-18', '07:00', 'Member story: how Sam ran their first 10K at 52.', ['instagram', 'tiktok']),
    hHours: post(harbour, '2026-12-18', '08:30', 'Holiday hours: open 8 to 2 on December 24 and 31, closed December 25 and 26.', ['facebook', 'instagram']),
    lShoot: post(lark, '2026-12-19', '11:00', 'Behind the shoot for this month\'s lookbook.', ['instagram', 'linkedin']),
    lWork: post(lark, '2026-12-19', '10:00', 'Workshop sign-ups for January are open.', ['facebook']),
    pStretch: post(peak, '2026-12-20', '09:00', 'Sunday stretch: 20 minutes, no equipment.', ['instagram', 'tiktok']),
  };
  for (const cl of [harbour, northwind, bloom, peak]) c.sendForApproval(cl.id);
  clock.t = T('2026-12-11T15:20:00Z');
  approve(harbour, wk.hMenu, 'Maya');
  approve(northwind, wk.nWhite, 'Dr. Ahmed');
  approve(bloom, wk.bWreath, 'Priya');
  clock.t = T('2026-12-12T14:00:00Z');
  approve(peak, wk.pStory, 'Jordan');
  await runTo(T('2026-12-15T23:30:00Z')); // Peak's timetable post was never approved, so it was held back.
  for (const p of [wk.nWhite]) c.markPosted(p.id);
  clock.t = T('2026-12-15T23:30:00Z');
  c.clientAct(bloom.approvalKey, wk.bWeek.id, { action: 'changes', name: 'Priya', comment: 'Can we say the berries are local? They\'re from Holland Marsh.' });
  clock.t = T('2026-12-16T13:10:00Z');
  approve(harbour, wk.hBarista, 'Maya');
  approve(harbour, wk.hHours, 'Maya');
  await runTo(start);
  clock.t = start;
  await c.tick();
  c.log('ok', 'Demo set up: Tidewater Social, with 5 clients.');
}

return { DEMO_NOW, demoSetup };
})();
window.ClocktowerEngine = mods;
})();
