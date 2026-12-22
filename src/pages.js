// The pages your clients see without signing in: the approval page and the monthly report.
// Plain HTML forms that work without JavaScript.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const nl = (s) => esc(s).replace(/\n/g, '<br>');

function shell(title, inner, foot = '') {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title><link rel="stylesheet" href="/client.css"></head><body><main class="cp">${inner}</main><footer class="cp-foot">${foot}</footer></body></html>`;
}
const chips = (p, platforms) => p.accounts.map((a) => `<span class="chip">${esc(platforms[a.platform].name)} · ${esc(a.name)}</span>`).join(' ');

/** The approval page: the posts waiting for this client's yes. */
export function approvalPage(v, platforms, { key, error = '', done = '' } = {}) {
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
export function reportPage(r, { key, prev, next }) {
  const plat = Object.entries(r.byPlatform);
  return shell(`${r.client}: ${r.monthLabel}`, `
<header><p class="co">${esc(r.agency)}</p><h1>${esc(r.client)}: ${esc(r.monthLabel)}</h1><p class="nav"><a href="/r/${esc(key)}/${esc(prev)}">Earlier month</a>${next ? ` · <a href="/r/${esc(key)}/${esc(next)}">Later month</a>` : ''}</p></header>
<section class="figs"><div><b>${r.published}</b><span>posts published</span></div><div><b>${r.approved}</b><span>approved</span></div><div><b>${r.onTime}</b><span>approved before their time</span></div>${r.missed ? `<div><b>${r.missed}</b><span>not approved in time, so held back</span></div>` : ''}</section>
${plat.length ? `<section class="card"><h2>Where</h2><ul>${plat.map(([k, n]) => `<li>${esc(k)}: ${n}</li>`).join('')}</ul></section>` : ''}
<section class="card"><h2>Posts</h2>${r.posts.length ? `<ul class="posts">${r.posts.map((p) => `<li><b>${esc(p.when)}</b> · ${esc(p.accounts.join(', '))}<br>${esc(short(p.text, 160))}${p.status !== 'Published' ? ` <span class="st">${esc(p.status)}</span>` : ''}</li>`).join('')}</ul>` : '<p>Nothing went out this month.</p>'}</section>`, `Made by ${esc(r.agency)} with Clocktower`);
}

export const notFound = () => shell('Link not working', '<header><h1>This link isn\'t working any more.</h1><p class="lede">Ask your agency for a new one.</p></header>');
const short = (t, n = 70) => { const s = String(t ?? '').replace(/\s+/g, ' '); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
