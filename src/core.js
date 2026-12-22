// Clocktower: clients and their accounts, posts in each client's calendar, approval links
// clients use without signing in, publishing at the time, the content library, monthly reports,
// CSV import and the dashboard's routes (shared by the server and the in-browser demo).
import { newId, newSecret, sealer } from './crypto.js';
import { InputError } from './store.js';
import { PLATFORMS, checkPage, toFacebook, toInstagram } from './publish.js';
import { local, at, label, validZone } from './when.js';
import { parseCsv } from './csv.js';

const clean = (s, max = 120) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const cleanBlock = (s, max = 5000) => String(s ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);
export const STATUSES = { draft: 'Draft', pending: 'Waiting for approval', changes: 'Changes asked', approved: 'Approved', due: 'Post by hand', published: 'Published', failed: 'Didn\'t publish', missed: 'Not approved in time' };
const COLORS = ['#6A2CC9', '#D93D86', '#11805F', '#C26A00', '#2C6BC9', '#B0306A', '#2F7A88', '#7A5C00'];
const MAX_IMAGE = 5 * 1024 * 1024;

export class Clocktower {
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
export async function dashboard(c, method, path, body = {}) {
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
