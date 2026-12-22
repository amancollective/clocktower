import { Store, memoryFiles } from '../src/store.js';
import { Clocktower } from '../src/core.js';
import * as sim from '../src/sim.js';

export const NOW = sim.DEMO_NOW;
/** A Clocktower with the demo agency, and a fake Graph API that records what was posted. */
export async function demo(opts = {}) {
  const clock = { t: opts.now ?? NOW };
  const calls = [];
  const fetch = async (url, o = {}) => {
    const u = new URL(url);
    const params = o.method === 'POST' ? Object.fromEntries(new URLSearchParams(o.body)) : Object.fromEntries(u.searchParams);
    calls.push({ method: o.method ?? 'GET', path: u.pathname, params });
    const J = (x, status = 200) => new Response(JSON.stringify(x), { status, headers: { 'Content-Type': 'application/json' } });
    if (opts.fail?.(u.pathname, params)) return J({ error: { code: 100, message: opts.fail(u.pathname, params) } }, 400);
    if (o.method !== 'POST') return J({ id: u.pathname.split('/').pop(), name: 'Test Page', instagram_business_account: { id: '1784100', username: 'testpage' } });
    if (u.pathname.endsWith('/photos')) return J({ id: 'ph1', post_id: 'page_post1' });
    if (u.pathname.endsWith('/feed')) return J({ id: 'page_feed1' });
    if (u.pathname.endsWith('/media')) return J({ id: 'container1' });
    if (u.pathname.endsWith('/media_publish')) return J({ id: 'igmedia1' });
    return J({ error: { message: 'unknown' } }, 400);
  };
  const store = new Store({ now: () => clock.t });
  const c = await Clocktower.create({ store, files: memoryFiles(), now: () => clock.t, secret: 'test', publicUrl: 'https://ct.example', fetch, demo: true });
  if (!opts.empty) await sim.demoSetup(c, clock);
  c.demo = opts.demo ?? false;
  return { c, clock, calls };
}
export const client = (c, name) => c.data.clients.find((x) => x.name === name);
export const PNG = (await import('../src/images.js')).DEMO_IMAGES.coffee;
// The smallest JPEG header Clocktower checks for, followed by filler.
export const JPEG = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]).toString('base64')}`;
