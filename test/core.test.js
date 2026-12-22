import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demo, client, JPEG, NOW } from './helpers.js';
import { dashboard } from '../src/core.js';

test('a post goes out only once it\'s approved, at its time, to Facebook and Instagram', async () => {
  const { c, clock, calls } = await demo();
  const h = c.saveClient(null, { name: 'Dune Bakery', needsApproval: true });
  const added = await c.addAccount(h.id, { platform: 'facebook', both: true, token: 'EAAREAL', pageId: '2001001001' });
  assert.deepEqual(added.map((a) => [a.platform, a.name]), [['facebook', 'Test Page'], ['instagram', '@testpage']]);
  const im = c.addImage(h.id, { data: JPEG, name: 'Latte' });
  const fb = h.accounts.find((a) => a.platform === 'facebook'), ig = h.accounts.find((a) => a.platform === 'instagram');
  calls.length = 0;
  const p = c.savePost(null, { client: h.id, date: '2026-12-21', time: '09:00', text: 'Monday latte art.', image: im.id, targets: [fb.id, ig.id] });
  assert.equal(p.status, 'draft');
  clock.t = Date.parse('2026-12-21T14:00:00Z');
  await c.tick();
  assert.equal(p.status, 'missed', 'a draft whose time came is held back');
  assert.equal(calls.filter((x) => x.method === 'POST' && /2001001001|1784100/.test(x.path)).length, 0, 'nothing was posted');
  const q = c.savePost(null, { client: h.id, date: '2026-12-22', time: '09:00', text: 'Tuesday treat.', image: im.id, targets: [fb.id, ig.id] });
  assert.equal(c.sendForApproval(h.id), 1);
  clock.t = Date.parse('2026-12-21T20:00:00Z');
  c.clientAct(h.approvalKey, q.id, { action: 'approve', name: 'Maya' });
  assert.equal(q.status, 'approved');
  assert.equal(q.approvedBy, 'Maya');
  await c.tick();
  assert.equal(q.status, 'approved', 'not before its time');
  clock.t = Date.parse('2026-12-22T14:00:30Z');
  await c.tick();
  assert.equal(q.status, 'published');
  const posts = calls.filter((x) => x.method === 'POST' && /2001001001|1784100/.test(x.path));
  assert.deepEqual(posts.map((x) => x.path), ['/v25.0/2001001001/photos', '/v25.0/1784100/media', '/v25.0/1784100/media_publish']);
  assert.equal(posts[0].params.url, `https://ct.example/m/${im.file}`);
  assert.equal(posts[0].params.caption, 'Tuesday treat.');
  assert.equal(posts[0].params.access_token, 'EAAREAL', 'the sealed token is opened to post');
  assert.equal(posts[2].params.creation_id, 'container1');
  assert.equal(q.results[fb.id].id, 'page_post1');
  await c.tick();
  assert.equal(calls.filter((x) => x.method === 'POST' && /2001001001|1784100/.test(x.path)).length, 3, 'it goes out once');
});

test('clients ask for changes or edit from the link; a link can be replaced', async () => {
  const { c } = await demo();
  const b = client(c, 'Bloom Florist');
  const v = c.forApproval(b.approvalKey);
  assert.equal(v.posts.length, 1);
  assert.equal(v.posts[0].status, 'changes');
  assert.match(v.posts[0].comments[0].text, /Holland Marsh/);
  c.savePost(v.posts[0].id, { text: 'Bouquet of the week: white ranunculus and local winter berries from Holland Marsh.' });
  c.sendForApproval(b.id);
  c.clientAct(b.approvalKey, v.posts[0].id, { action: 'approve', name: 'Priya', text: 'Bouquet of the week: white ranunculus and winter berries from Holland Marsh, Ontario.' });
  const p = c.store.post(v.posts[0].id);
  assert.equal(p.status, 'approved');
  assert.match(p.text, /Ontario/, 'Bloom lets the client edit');
  const n = client(c, 'Northwind Dental');
  const w = c.forApproval(n.approvalKey).posts[0];
  c.clientAct(n.approvalKey, w.id, { action: 'approve', text: 'Changed by the client' });
  assert.doesNotMatch(c.store.post(w.id).text, /Changed by the client/, 'Northwind doesn\'t allow edits, so the text stays');
  assert.throws(() => c.clientAct(n.approvalKey, w.id, { action: 'approve' }), /isn't waiting/);
  assert.throws(() => c.clientAct(n.approvalKey, c.data.posts.find((x) => x.client === b.id).id, { action: 'approve' }), /isn't waiting/, 'one client\'s link can\'t touch another\'s posts');
  const old = n.approvalKey;
  await dashboard(c, 'POST', `/api/clients/${n.id}/link`, { which: 'approval' });
  assert.throws(() => c.forApproval(old), /isn't working/);
});

test('platform limits, and posting by hand where there\'s no API', async () => {
  const { c, clock } = await demo();
  const p = client(c, 'Peak Fitness');
  const ig = p.accounts.find((a) => a.platform === 'instagram'), tt = p.accounts.find((a) => a.platform === 'tiktok');
  assert.throws(() => c.savePost(null, { client: p.id, date: '2026-12-23', time: '07:00', text: 'No picture', targets: [ig.id] }), /Instagram needs an image/);
  const x = await c.addAccount(p.id, { platform: 'x', name: '@peak' });
  assert.throws(() => c.savePost(null, { client: p.id, date: '2026-12-23', time: '07:00', text: 'a'.repeat(281), targets: [x[0].id] }), /X takes up to 280 characters, and this is 281/);
  const post = c.savePost(null, { client: p.id, date: '2026-12-23', time: '07:00', text: 'Hand posted.', targets: [tt.id] });
  c.approveByYou(post.id);
  clock.t = Date.parse('2026-12-23T12:01:00Z');
  await c.tick();
  assert.equal(post.status, 'due');
  c.markPosted(post.id);
  assert.equal(post.status, 'published');
});

test('a failed post says why and can be tried again', async () => {
  const { c, clock, calls } = await demo({ fail: (p) => (p.endsWith('/feed') ? 'The user hasn\'t authorized the application to perform this action' : null) });
  const l = client(c, 'Lark Studio');
  const fb = l.accounts.find((a) => a.platform === 'facebook');
  const post = c.savePost(null, { client: l.id, date: '2026-12-21', time: '10:00', text: 'Text only.', link: 'https://lark.example/workshops', targets: [fb.id] });
  assert.equal(post.status, 'approved', 'Lark doesn\'t need approval');
  clock.t = Date.parse('2026-12-21T15:00:00Z');
  await c.tick();
  assert.equal(post.status, 'failed');
  assert.match(post.results[fb.id].error, /Meta said: The user hasn't authorized/);
  assert.equal(calls.filter((x) => x.path.endsWith('/feed')).at(-1).params.link, 'https://lark.example/workshops');
  assert.ok(c.data.logs.some((x) => /couldn't post to Facebook/.test(x.text)));
  const before = calls.filter((x) => x.path.endsWith('/feed')).length;
  await c.retry(post.id);
  assert.equal(calls.filter((x) => x.path.endsWith('/feed')).length, before + 1, 'tried again');
  assert.equal(post.status, 'failed');
});

test('images: JPEG and PNG only, checked, kept per client', async () => {
  const { c } = await demo();
  const h = client(c, 'Harbour Coffee');
  assert.throws(() => c.addImage(h.id, { data: 'data:image/gif;base64,R0lGOD' }), /JPEG or PNG/);
  assert.throws(() => c.addImage(h.id, { data: 'data:image/jpeg;base64,iVBORw0KGgo=' }), /isn't the image it says/);
  const im = c.addImage(h.id, { data: JPEG });
  assert.equal(c.files.get(im.file).length > 10, true);
  const other = client(c, 'Peak Fitness');
  assert.throws(() => c.savePost(null, { client: other.id, date: '2026-12-23', time: '07:00', text: 'x', image: im.id, targets: [other.accounts[0].id] }), /this client's library/);
});

test('import from CSV, and the monthly report', async () => {
  const { c } = await demo();
  const n = client(c, 'Northwind Dental');
  const r = c.importCsv(n.id, 'Date,Time,Platforms,Text,Link\n2026-12-28,10:00,"Facebook, LinkedIn",Year in review,\n2026-12-29 9:30,,linkedin,New hours,https://northwind.example\n2026-12-30,10:00,myspace,Old network,\n');
  assert.equal(r.added, 2);
  assert.match(r.skipped[0], /Row 4: Choose at least one account/);
  const r2 = c.importCsv(n.id, 'date,time,platforms,text,image\n2026-12-28,12:00,instagram,Smile!,smile\n2026-12-28,13:00,instagram,No picture,\n2026-12-28,14:00,instagram,Wrong picture,Teeth\n');
  assert.equal(r2.added, 1);
  assert.equal(c.data.posts.find((p) => p.text === 'Smile!').image, c.data.media.find((m) => m.client === n.id).id);
  assert.match(r2.skipped[0], /Row 3: Instagram needs an image/);
  assert.match(r2.skipped[1], /Row 4: There's no image called "Teeth"/);
  const rep = c.report(n.id, '2026-11');
  assert.equal(rep.published, 1);
  assert.equal(rep.missed, 1);
  assert.deepEqual(rep.byPlatform, { Facebook: 1, Instagram: 1 });
  assert.equal(rep.monthLabel, 'November 2026');
});

test('the demo week', async () => {
  const { c } = await demo();
  const st = c.state();
  const by = (s) => st.posts.filter((p) => p.status === s).length;
  assert.equal(by('missed'), 2);
  assert.equal(by('changes'), 1);
  assert.equal(by('due'), 1);
  assert.equal(st.clients.length, 5);
  assert.equal(st.clients[0].accounts.some((a) => 'token' in a), false, 'tokens never leave the server');
  assert.equal(NOW, c.now());
});
