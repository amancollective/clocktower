// Runs Clocktower.
//   /app/                     the dashboard: the calendar, clients, posts, library and reports
//   /a/<key>                  a client's approval page (no sign-in; the key is the password)
//   /r/<key>/<YYYY-MM>        a client's monthly report
//   /m/<file>                 images, so Meta can download them when a post goes out
// Settings:
//   PORT, HOST                where to listen (default 127.0.0.1:8080; set HOST=0.0.0.0 on a server)
//   CLOCKTOWER_PASSWORD       your dashboard password (needed when not on your own computer)
//   CLOCKTOWER_SECRET         seals the Meta tokens, and signs sign-ins. Keep it safe.
//   CLOCKTOWER_PUBLIC_URL     the https address of this server, for links and images
//   CLOCKTOWER_DATA_DIR       where everything is kept (default ./data)
//   CLOCKTOWER_TRUST_PROXY    set to 1 behind a proxy such as Render's
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { fileStore, InputError } from './src/store.js';
import { Clocktower, dashboard } from './src/core.js';
import { PLATFORMS } from './src/publish.js';
import { local } from './src/when.js';
import * as pages from './src/pages.js';
import { sameText, loadSecret, sessions, readCookie, sessionCookie, limiter, COOKIE } from './src/auth.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.join(here, 'site');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2' };
const PUBLIC_CSP = "default-src 'none'; img-src 'self'; style-src 'self'; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const CSP = "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const LOOPBACK = (ip) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';

export function staticFile(urlPath) {
  let rel;
  try { rel = decodeURIComponent(urlPath); } catch { return null; }
  if (rel.endsWith('/')) rel += 'index.html';
  const parts = rel.split('/').filter(Boolean);
  if (!parts.length || !['app', 'shared', 'fonts', 'logo.svg', 'favicon.svg', 'index.html', 'docs.css', 'client.css', 'example.png'].includes(parts[0])) return null;
  if (parts.some((p) => p === '..' || p.startsWith('.'))) return null;
  const file = path.join(SITE, ...parts);
  return file.startsWith(SITE + path.sep) ? file : null;
}

export async function createServer({ env = process.env, dataDir, log = console.log, now = () => Date.now(), fetch: f = globalThis.fetch } = {}) {
  const dir = dataDir ?? env.CLOCKTOWER_DATA_DIR ?? path.join(here, 'data');
  const store = await fileStore(dir, { now });
  const password = env.CLOCKTOWER_PASSWORD || '';
  const trustProxy = env.CLOCKTOWER_TRUST_PROXY === '1';
  const secret = loadSecret(env, dir);
  const auth = sessions(secret, { now });
  const version = crypto.createHash('sha256').update(password).digest('hex').slice(0, 12);
  const loginLimit = limiter({ max: 10, windowMs: 15 * 60e3, now });
  const publicUrl = String(env.CLOCKTOWER_PUBLIC_URL || '').replace(/\/$/, '');
  const pageLimit = limiter({ max: 60, windowMs: 15 * 60e3, now });
  const clocktower = await Clocktower.create({ store, files: store.files, secret: secret.toString('base64'), fetch: f, now, publicUrl, log: (level, text) => { if (level !== 'ok') log(text); } });

  const send = (res, status, data, extra = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra });
    res.end(JSON.stringify(data));
  };
  const remoteOf = (req) => (trustProxy ? String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() || req.socket.remoteAddress : req.socket.remoteAddress);
  const signedIn = (req) => {
    const ses = auth.read(readCookie(req.headers.cookie, COOKIE));
    if (ses?.who === 'owner' && password && ses.version === version) return true;
    return !password && LOOPBACK(remoteOf(req)) && !(req.headers['x-forwarded-for'] && !trustProxy);
  };
  async function readRaw(req, max) {
    const chunks = [];
    let total = 0;
    for await (const c of req) { total += c.length; if (total > max) throw new InputError('That\'s too big.', 413); chunks.push(c); }
    return Buffer.concat(chunks);
  }
  const readJson = async (req, max = 200000) => { const t = (await readRaw(req, max)).toString('utf8'); try { return JSON.parse(t || '{}'); } catch { throw new InputError("The request isn't valid JSON."); } };

  const html = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex', 'Content-Security-Policy': PUBLIC_CSP }); res.end(body); };
  async function approval(req, res, key, url) {
    if (!pageLimit.take(remoteOf(req))) return html(res, 429, pages.notFound());
    let v;
    try { v = clocktower.forApproval(key); } catch (e) { if (e instanceof InputError) return html(res, 404, pages.notFound()); throw e; }
    if (req.method === 'GET' || req.method === 'HEAD') return html(res, 200, pages.approvalPage(v, PLATFORMS, { key, done: url.searchParams.get('done') === 'approve' ? 'Approved. Thank you!' : url.searchParams.get('done') === 'changes' ? `Sent to ${v.agency}.` : '' }));
    if (req.method !== 'POST') { res.writeHead(405, { Allow: 'GET, POST' }); return res.end(); }
    const form = Object.fromEntries(new URLSearchParams((await readRaw(req, 300000)).toString('utf8')));
    try { clocktower.clientAct(key, form.post, form); } catch (e) {
      if (!(e instanceof InputError)) throw e;
      return html(res, e.status === 409 ? 409 : 400, pages.approvalPage(clocktower.forApproval(key), PLATFORMS, { key, error: e.message }));
    }
    res.writeHead(303, { Location: `/a/${key}?done=${form.action === 'approve' ? 'approve' : 'changes'}` });
    return res.end();
  }
  function report(req, res, key, month) {
    if (!pageLimit.take(remoteOf(req))) return html(res, 429, pages.notFound());
    let c;
    try { c = clocktower.clientByKey(key, 'report'); } catch { return html(res, 404, pages.notFound()); }
    const m = month ?? local(now(), clocktower.tz).date.slice(0, 7);
    let r;
    try { r = clocktower.report(c.id, m); } catch { return html(res, 404, pages.notFound()); }
    const shift = (n) => { const d = new Date(`${m}-15T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };
    const thisMonth = local(now(), clocktower.tz).date.slice(0, 7);
    return html(res, 200, pages.reportPage(r, { key, prev: shift(-1), next: m < thisMonth ? shift(1) : null }));
  }

  async function dash(req, res, url) {
    const method = req.method;
    const route = url.pathname.replace(/\/+$/, '');
    let m;
    if (route === '/api/login' && method === 'POST') {
      if (req.headers['x-clocktower'] !== '1') return send(res, 403, { error: 'Sign in from the dashboard.' });
      if (!loginLimit.take(remoteOf(req))) return send(res, 429, { error: 'Too many tries. Wait 15 minutes and try again.' });
      const b = await readJson(req, 10000);
      if (!password || !sameText(String(b.password ?? ''), password)) return send(res, 401, { error: password ? 'That password isn\'t right.' : 'Set CLOCKTOWER_PASSWORD to sign in from another device.' });
      return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(auth.make('owner', version), { secure: trustProxy || req.socket.encrypted, days: 30 }) });
    }
    if (route === '/api/logout' && method === 'POST') return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', {}) });
    if (!signedIn(req)) return send(res, 401, { error: 'Please sign in.', passwordSet: Boolean(password) });
    if (method !== 'GET' && req.headers['x-clocktower'] !== '1') return send(res, 403, { error: 'Changes must come from the dashboard.' });
    const body = method === 'GET' ? {} : await readJson(req, /\/images$/.test(route) ? 8e6 : 2e6);
    const r = await dashboard(clocktower, method, route, body);
    if (r) return send(res, r.status, { passwordSet: Boolean(password), ...r.data });
    return send(res, 404, { error: 'Not found.' });
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let m;
    try {
      if (url.pathname === '/health') return send(res, 200, { ok: true });
      if (url.pathname.startsWith('/api/')) return await dash(req, res, url);
      if ((m = url.pathname.match(/^\/a\/([A-Za-z0-9_-]{10,60})\/?$/))) return await approval(req, res, m[1], url);
      if ((m = url.pathname.match(/^\/r\/([A-Za-z0-9_-]{10,60})(?:\/(\d{4}-\d{2}))?\/?$/)) && req.method === 'GET') return report(req, res, m[1], m[2]);
      if ((m = url.pathname.match(/^\/m\/(im_[a-z0-9]+\.(jpg|png))$/)) && (req.method === 'GET' || req.method === 'HEAD')) {
        const bytes = store.files.get(m[1]);
        if (!bytes || !clocktower.data.media.some((x) => x.file === m[1])) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'Content-Type': TYPES[`.${m[2]}`], 'Content-Length': bytes.length, 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex' });
        return res.end(req.method === 'HEAD' ? undefined : bytes);
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
      if (url.pathname === '/' || url.pathname === '/app') { res.writeHead(302, { Location: '/app/' }); return res.end(); }
      const file = staticFile(url.pathname);
      if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found.'); }
      const headers = { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
      if (file.endsWith('.html')) headers['Content-Security-Policy'] = CSP;
      res.writeHead(200, headers);
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).pipe(res);
    } catch (e) {
      const status = e instanceof InputError ? e.status : 500;
      if (status === 500) log(e);
      if (res.headersSent) return res.end();
      send(res, status, { error: status === 500 ? 'Something went wrong.' : e.message });
    }
  });
  server.on('close', () => store.flush());
  Object.assign(server, { store, clocktower, password });
  const timer = setInterval(() => clocktower.tick().catch((e) => log(e)), 60e3);
  timer.unref();
  server.on('close', () => clearInterval(timer));
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 8080;
  let server;
  try { server = await createServer(); } catch (e) { console.error(e.message); process.exit(1); }
  server.listen(port, process.env.HOST || '127.0.0.1', () => {
    console.log(`Clocktower is running at http://localhost:${port}/app/`);
    if (!server.password) console.log('  No CLOCKTOWER_PASSWORD set, so the dashboard only works from this computer.');
    if (!process.env.CLOCKTOWER_PUBLIC_URL) console.log('  No CLOCKTOWER_PUBLIC_URL set, so approval links can\'t be shared and Meta can\'t fetch images.');
  });
  const stop = () => { server.store.flush(); process.exit(0); };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
