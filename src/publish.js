// Publishing to Facebook Pages and Instagram business accounts through Meta's Graph API.
// Other platforms are published by hand: Clocktower tells you when a post is due and gives
// you the words and the image, and you mark it as posted.
import { request, SourceError } from './http.js';

export const GRAPH_VERSION = 'v25.0';
const G = `https://graph.facebook.com/${GRAPH_VERSION}`;
export const PLATFORMS = {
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
export async function checkPage(f, token, pageId) {
  const page = await client(f, token).get(pageId, { fields: 'id,name,instagram_business_account{id,username}' });
  if (!page?.id) throw new SourceError('Meta didn\'t return that Page. Check the Page ID.');
  const ig = page.instagram_business_account;
  return { page: { id: page.id, name: page.name }, instagram: ig ? { id: ig.id, username: ig.username } : null };
}

/** One post to a Facebook Page: a photo with a caption, or text with an optional link. Returns the post's ID. */
export async function toFacebook(f, token, pageId, { text, link, imageUrl }) {
  const c = client(f, token);
  if (imageUrl) {
    const r = await c.post(`${pageId}/photos`, { url: imageUrl, caption: [text, link].filter(Boolean).join('\n\n') });
    return r?.post_id ?? r?.id;
  }
  const r = await c.post(`${pageId}/feed`, { message: text, ...(link ? { link } : {}) });
  return r?.id;
}

/** One post to Instagram: a container with the image and caption, then publishing it. Returns the media ID. */
export async function toInstagram(f, token, igId, { text, imageUrl }) {
  if (!imageUrl) throw new SourceError('Instagram needs an image.');
  const c = client(f, token);
  const box = await c.post(`${igId}/media`, { image_url: imageUrl, caption: text });
  if (!box?.id) throw new SourceError('Meta didn\'t make the Instagram post.');
  const r = await c.post(`${igId}/media_publish`, { creation_id: box.id });
  return r?.id;
}
