import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from '../server.mjs';
import { NOW, JPEG } from './helpers.js';

test('sign-in, a client, an image, approval from the link, the report and the image address', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clocktower-'));
  const fetch = async (url) => new Response(JSON.stringify({ id: new URL(url).pathname.split('/').pop(), name: 'Fern Cafe', instagram_business_account: { id: '1785', username: 'ferncafe' } }), { status: 200 });
  const server = await createServer({ env: { CLOCKTOWER_PASSWORD: 'correct horse', CLOCKTOWER_PUBLIC_URL: 'https://ct.example' }, dataDir: dir, log: () => {}, now: () => NOW, fetch });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  const call = async (method, p, body, headers = {}) => {
    const form = typeof body === 'string';
    const res = await fetch2(base + p, { method, redirect: 'manual', headers: { 'X-Clocktower': '1', ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json' } : {}), ...headers }, body: body ? (form ? body : JSON.stringify(body)) : undefined });
    const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    const text = await res.text();
    let data = text; try { data = JSON.parse(text); } catch { /* html */ }
    return { status: res.status, data, headers: res.headers };
  };
  const fetch2 = globalThis.fetch;
  try {
    assert.equal((await call('GET', '/api/state')).status, 401);
    assert.equal((await call('POST', '/api/login', { password: 'nope' })).status, 401);
    assert.equal((await call('POST', '/api/login', { password: 'correct horse' })).status, 200);
    const cl = (await call('POST', '/api/clients', { name: 'Fern Cafe', contact: 'Ola' })).data.client;
    const acc = await call('POST', `/api/clients/${cl}/accounts`, { platform: 'facebook', both: true, token: 'EAASECRET', pageId: '3003003003' });
    assert.match(acc.data.message, /Added Facebook Fern Cafe and Instagram @ferncafe/);
    const img = await call('POST', `/api/clients/${cl}/images`, { data: JPEG, name: 'Croissant' });
    const st = img.data;
    const im = st.media.find((x) => x.id === img.data.image);
    const targets = st.clients[0].accounts.map((a) => a.id);
    const post = await call('POST', '/api/posts', { client: cl, date: '2026-12-21', time: '08:00', text: 'Fresh croissants & <coffee>', image: im.id, targets });
    assert.match(post.data.message, /draft/);
    assert.match((await call('POST', `/api/clients/${cl}/send`, {})).data.message, /^1 post sent for approval/);
    const link = new URL(st.clients[0].approvalUrl).pathname;
    // The client's page: no sign-in, escaped, with the image.
    const page = await fetch2(base + link);
    const html = await page.text();
    assert.equal(page.status, 200);
    assert.match(html, /Fresh croissants &amp; &lt;coffee&gt;/);
    assert.match(html, new RegExp(`src="/m/${im.file}"`));
    assert.match(page.headers.get('content-security-policy'), /default-src 'none'/);
    assert.equal(page.headers.get('x-robots-tag'), 'noindex');
    const picture = await fetch2(`${base}/m/${im.file}`);
    assert.equal(picture.status, 200);
    assert.equal(picture.headers.get('content-type'), 'image/jpeg');
    assert.equal((await fetch2(`${base}/m/im_nothere.jpg`)).status, 404);
    const postId = post.data.post;
    const changes = await fetch2(base + link, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `post=${postId}&action=changes&name=Ola&comment=Say%20oat%20milk%20too` });
    assert.equal(changes.status, 303);
    let s2 = (await call('GET', '/api/state')).data;
    assert.equal(s2.posts.find((p) => p.id === postId).status, 'changes');
    await call('POST', `/api/clients/${cl}/send`, {});
    const ok = await fetch2(base + link, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `post=${postId}&action=approve&name=Ola` });
    assert.equal(ok.status, 303);
    assert.match(await (await fetch2(base + ok.headers.get('location'))).text(), /Approved\. Thank you!/);
    s2 = (await call('GET', '/api/state')).data;
    assert.equal(s2.posts.find((p) => p.id === postId).approvedBy, 'Ola');
    assert.equal((await fetch2(`${base}/a/${'x'.repeat(24)}`)).status, 404);
    const rep = await fetch2(`${base}${new URL(s2.clients[0].reportUrl).pathname}/2026-12`);
    assert.match(await rep.text(), /Fern Cafe: December 2026/);
    server.store.flush();
    const saved = fs.readFileSync(path.join(dir, 'clocktower.json'), 'utf8');
    assert.equal(saved.includes('EAASECRET'), false, 'the token is sealed');
    assert.equal(fs.existsSync(path.join(dir, 'media', im.file)), true);
    assert.equal((await call('GET', '/app/../server.mjs')).status, 404);
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
