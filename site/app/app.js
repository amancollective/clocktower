/* Clocktower's dashboard: a week calendar across your clients, the post editor, clients with
   their accounts and approval links, the image library, monthly reports and settings. On
   GitHub Pages (or with #demo) it runs a demo: the same code, with a made-up agency and five
   clients, kept in this tab. Nothing is posted anywhere. */
(function () {
  'use strict';
  var E = window.ClocktowerEngine;
  if (location.hash.indexOf('#demo') === 0) { try { sessionStorage.setItem('clocktower-demo', '1'); } catch (e) { /* private mode */ } history.replaceState(null, '', location.pathname + '#/'); }
  var DEMO = location.hostname.endsWith('github.io') || location.protocol === 'file:' || (function () { try { return sessionStorage.getItem('clocktower-demo') === '1'; } catch (e) { return false; } })();
  var S = null, D = null, CLOCK = null;
  var ui = { busy: false, week: null, filter: null, draft: null, draftKey: null, sees: null, report: null, blobs: {} };
  var ABBR = { facebook: 'FB', instagram: 'IG', linkedin: 'in', tiktok: 'TT', x: 'X', threads: 'TH', pinterest: 'P' };
  var $ = function (id) { return document.getElementById(id); };
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v === undefined || v === null || v === false) return;
      if (k === 'text') n.textContent = v; else if (k === 'class') n.className = v; else if (k === 'style') n.style.setProperty('--cc', v); else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), v);
      else if (k === 'value') n.value = v; else if (k === 'checked' || k === 'disabled' || k === 'selected') n[k] = Boolean(v); else n.setAttribute(k, v === true ? '' : v);
    });
    (kids || []).forEach(function (c) { if (c !== null && c !== undefined && c !== false) n.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c); });
    return n;
  }
  function toast(t) { var x = $('toast'); x.textContent = t; x.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(function () { x.hidden = true; }, 6500); }
  function head(title, acts) { return el('div', { class: 'head' }, [el('h1', { text: title }), el('div', { class: 'acts' }, acts || [])]); }
  function field(label, input, hint) { return el('label', {}, [label, hint ? el('span', { class: 'hint', text: hint }) : null, input]); }
  function check(label, input) { return el('label', { class: 'check' }, [input, label]); }
  function nowMs() { return DEMO ? CLOCK.t : Date.now(); }
  function ago(iso) { if (!iso) return 'never'; var s = Math.round((nowMs() - Date.parse(iso)) / 1000); if (s < 60) return 'just now'; if (s < 3600) return Math.round(s / 60) + ' min ago'; if (s < 86400) return Math.round(s / 3600) + ' h ago'; return Math.round(s / 86400) + ' d ago'; }
  function short(t, n) { var s = String(t || '').replace(/\s+/g, ' '); n = n || 70; return s.length > n ? s.slice(0, n - 1) + '…' : s; }
  function client(id) { return S.clients.find(function (c) { return c.id === id; }); }
  function post(id) { return S.posts.find(function (p) { return p.id === id; }); }
  function full(url) { return url.charAt(0) === '/' ? location.origin + url : url; }
  function imgSrc(file) {
    if (!file) return '';
    if (!DEMO) return '/m/' + encodeURIComponent(file);
    if (!ui.blobs[file]) { var b = D.files.get(file); if (!b) return ''; ui.blobs[file] = URL.createObjectURL(new Blob([b], { type: /\.png$/.test(file) ? 'image/png' : 'image/jpeg' })); }
    return ui.blobs[file];
  }
  function media(id) { return S.media.find(function (m) { return m.id === id; }); }
  function pill(status) { return el('span', { class: 'st ' + status, text: S.statuses[status] }); }
  function plat(p) { return el('span', { class: 'pi ' + p, title: S.platforms[p].name, text: ABBR[p] }); }
  // Dates are the agency's own days, written YYYY-MM-DD.
  function addDays(d, n) { var t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); }
  function monday(d) { var t = new Date(d + 'T12:00:00Z'); return addDays(d, -((t.getUTCDay() + 6) % 7)); }
  function dayName(d, opts) { return new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', Object.assign({ timeZone: 'UTC' }, opts)); }
  function clock12(hm) { var h = Number(hm.slice(0, 2)), m = hm.slice(3); return (h % 12 || 12) + (m === '00' ? '' : ':' + m) + (h < 12 ? ' AM' : ' PM'); }

  async function call(method, path, body) {
    var r;
    if (DEMO) {
      r = await E.core.dashboard(D, method, path, body || {});
      if (!r) r = { status: 404, data: { error: 'Not found.' } };
      r = JSON.parse(JSON.stringify(r));
    } else {
      var res = await fetch(path, { method: method, credentials: 'same-origin', headers: Object.assign({ 'X-Clocktower': '1' }, body !== undefined ? { 'Content-Type': 'application/json' } : {}), body: body === undefined ? undefined : JSON.stringify(body) });
      var data = {};
      try { data = await res.json(); } catch (e) { /* not JSON */ }
      if (res.status === 401) { showLogin(); throw new Error(data.error || 'Please sign in.'); }
      r = { status: res.status, data: data };
    }
    if (r.data.posts && r.data.clients) S = r.data;
    if (r.status >= 400) throw new Error(r.data.error || 'Something went wrong. Try again.');
    return r.data;
  }
  async function act(method, path, body, done) {
    if (ui.busy) return null;
    ui.busy = true;
    try { var r = await call(method, path, body); var msg = typeof done === 'function' ? done(r) : done || r.message; if (msg) toast(msg); return r; } catch (e) { toast(e.message); return null; } finally { ui.busy = false; render(); }
  }
  async function demoSetup() {
    CLOCK = { t: E.sim.DEMO_NOW };
    var store = new E.store.Store({ now: function () { return CLOCK.t; } });
    D = await E.core.Clocktower.create({ store: store, files: E.store.memoryFiles(), now: function () { return CLOCK.t; }, secret: 'demo-secret', publicUrl: 'https://clocktower.tidewater.example', demo: true });
    await E.sim.demoSetup(D, CLOCK);
    S = D.state();
  }

  function route() { var h = location.hash.replace(/^#\/?/, ''); var q = h.split('?'); return { parts: (q[0] || 'calendar').split('/'), query: new URLSearchParams(q[1] || '') }; }
  function render() {
    if (!S) return;
    $('shell').hidden = false;
    $('demo-bar').hidden = !DEMO;
    var r = route(), v = r.parts;
    var nav = v[0] === 'post' || v[0] === 'new' ? 'calendar' : v[0] === 'client' ? 'clients' : v[0];
    document.querySelectorAll('[data-nav]').forEach(function (a) { a.classList.toggle('on', a.getAttribute('data-nav') === nav); });
    var main = $('main');
    var keep = document.activeElement && main.contains(document.activeElement) ? document.activeElement.id : null;
    main.textContent = '';
    var page;
    if (v[0] === 'post' && post(v[1])) page = editorPage(post(v[1]), null);
    else if (v[0] === 'new') page = editorPage(null, r.query);
    else if (v[0] === 'clients') page = clientsPage();
    else if (v[0] === 'client' && client(v[1])) page = clientPage(client(v[1]));
    else if (v[0] === 'library') page = libraryPage();
    else if (v[0] === 'reports') page = reportsPage();
    else if (v[0] === 'settings') page = settingsPage();
    else if (v[0] === 'logs') page = logsPage();
    else page = calendarPage();
    main.appendChild(page);
    if (keep && $(keep)) $(keep).focus();
  }

  /* ------------------------------------------------------------ calendar */
  function attention() {
    var weekAgo = nowMs() - 7 * 864e5, out = [];
    S.posts.forEach(function (p) {
      var c = client(p.client), why = null;
      if (p.status === 'changes') { var last = p.comments.filter(function (x) { return x.client; }).pop(); why = (last ? last.by : 'Your client') + ' asked for changes'; }
      else if (p.status === 'due') why = 'Post it by hand on ' + p.accounts.filter(function (a) { return a.result && a.result.status === 'due'; }).map(function (a) { return S.platforms[a.platform].name; }).join(' and ');
      else if (p.status === 'failed') why = 'Didn\'t publish. Open it to see why';
      else if (p.status === 'missed' && p.at > weekAgo) why = 'Not approved in time, so it wasn\'t published';
      else if (p.status === 'draft' && p.at > nowMs() && p.at < nowMs() + 3 * 864e5 && c.needsApproval) why = 'Still a draft, and its time is soon';
      if (why) out.push(el('a', { href: '#/post/' + p.id, style: c.color }, [el('span', { class: 'dot' }), el('b', { text: c.name }), el('span', { text: short(p.text, 60) }), el('span', { class: 'why', text: why + ' · ' + p.short })]));
    });
    return out;
  }
  function calendarPage() {
    if (!ui.week) ui.week = monday(S.today);
    var days = [0, 1, 2, 3, 4, 5, 6].map(function (i) { return addDays(ui.week, i); });
    var label = dayName(days[0], { month: 'long', day: 'numeric' }) + ' to ' + (days[0].slice(5, 7) === days[6].slice(5, 7) ? String(Number(days[6].slice(8))) : dayName(days[6], { month: 'long', day: 'numeric' })) + ', ' + days[6].slice(0, 4);
    var acts = [
      el('div', { class: 'week-nav' }, [
        el('button', { class: 'btn small', type: 'button', text: 'Earlier', 'aria-label': 'The week before', onclick: function () { ui.week = addDays(ui.week, -7); render(); } }),
        el('b', { text: label }),
        el('button', { class: 'btn small', type: 'button', text: 'Later', 'aria-label': 'The week after', onclick: function () { ui.week = addDays(ui.week, 7); render(); } }),
        ui.week !== monday(S.today) ? el('button', { class: 'btn small', type: 'button', text: 'This week', onclick: function () { ui.week = monday(S.today); render(); } }) : null,
      ]),
      DEMO ? el('button', { class: 'btn', type: 'button', text: 'Move the demo clock 2 hours', onclick: async function () { CLOCK.t += 2 * 3600e3; await act('POST', '/api/tick', {}); } }) : null,
      el('a', { class: 'btn primary', href: '#/new', text: 'New post' }),
    ];
    var a = attention();
    var filter = el('div', { class: 'filter', role: 'group', 'aria-label': 'Show one client' }, [el('button', { type: 'button', class: ui.filter ? '' : 'on', 'aria-pressed': String(!ui.filter), text: 'All clients', onclick: function () { ui.filter = null; render(); } })].concat(S.clients.map(function (c) {
      return el('button', { type: 'button', class: ui.filter === c.id ? 'on' : '', 'aria-pressed': String(ui.filter === c.id), style: c.color, onclick: function () { ui.filter = ui.filter === c.id ? null : c.id; render(); } }, [el('span', { class: 'dot' }), c.name, c.waiting ? ' (' + c.waiting + ' waiting)' : '']);
    })));
    var week = el('div', { class: 'week' }, days.map(function (d) {
      var list = S.posts.filter(function (p) { return p.date === d && (!ui.filter || p.client === ui.filter); }).sort(function (x, y) { return x.at - y.at; });
      return el('section', { class: 'day' + (d === S.today ? ' today' : d < S.today ? ' past' : ''), 'aria-label': dayName(d, { weekday: 'long', month: 'long', day: 'numeric' }) }, [
        el('div', { class: 'day-h' }, [el('span', {}, [el('b', { text: dayName(d, { weekday: 'short' }) }), ' ' + Number(d.slice(8))]), d >= S.today ? el('button', { type: 'button', text: '+', title: 'New post on this day', 'aria-label': 'New post on ' + dayName(d, { weekday: 'long', month: 'long', day: 'numeric' }), onclick: function () { location.hash = '#/new?date=' + d + (ui.filter ? '&client=' + ui.filter : ''); } }) : null]),
      ].concat(list.map(card)));
    }));
    return el('div', {}, [head('Calendar', acts), a.length ? el('div', { class: 'attn', 'aria-label': 'Needs you' }, [el('h2', { text: a.length === 1 ? '1 post needs you' : a.length + ' posts need you' })].concat(a)) : null, filter, week]);
  }
  function card(p) {
    var c = client(p.client);
    return el('a', { class: 'pc', href: '#/post/' + p.id, style: c.color }, [
      el('span', { class: 't', text: clock12(p.time) }), el('b', { text: c.name }), el('span', { class: 'x', text: p.text || '(image only)' }),
      el('span', { class: 'ps' }, p.accounts.map(function (a) { return plat(a.platform); })), pill(p.status),
    ]);
  }

  /* ------------------------------------------------------------ the post editor */
  function editorPage(p, q) {
    var key = p ? p.id : 'new:' + (q.get('client') || '') + ':' + (q.get('date') || '');
    if (ui.draftKey !== key) {
      ui.draftKey = key;
      var cl0 = p ? client(p.client) : client(q.get('client')) || S.clients[0];
      ui.draft = p ? { client: p.client, targets: p.targets.slice(), date: p.date, time: p.time, text: p.text || '', link: p.link || '', image: p.image || '' }
        : { client: cl0 ? cl0.id : '', targets: cl0 ? cl0.accounts.map(function (a) { return a.id; }) : [], date: q.get('date') || addDays(S.today, 1), time: '09:00', text: '', link: '', image: '' };
    }
    var d = ui.draft;
    if (!S.clients.length) return el('div', {}, [head('New post'), el('div', { class: 'card' }, [el('p', { text: 'Add a client first.' }), el('a', { class: 'btn primary', href: '#/clients', text: 'Add a client' })])]);
    var c = client(d.client);
    var gone = p && ['published', 'due'].indexOf(p.status) >= 0;
    var text = el('textarea', { id: 'post-text', class: 'post-text', value: d.text, disabled: gone, placeholder: 'Write the post', oninput: function () { d.text = text.value; counts(); prev(); } });
    var countBox = el('div', { class: 'counts', 'aria-live': 'polite' });
    function counts() {
      countBox.textContent = '';
      var seen = {};
      c.accounts.filter(function (a) { return d.targets.indexOf(a.id) >= 0 && !seen[a.platform] && (seen[a.platform] = true); }).forEach(function (a) {
        var P = S.platforms[a.platform], n = Array.from(d.text).length + (d.link && a.platform !== 'facebook' ? d.link.length + 2 : 0);
        countBox.appendChild(el('span', { class: n > P.max ? 'over' : '', text: P.name + ' ' + n.toLocaleString('en-US') + ' of ' + P.max.toLocaleString('en-US') }));
      });
    }
    counts();
    var previewBox = el('div', { class: 'preview' });
    function prev() {
      previewBox.textContent = '';
      var m = d.image ? media(d.image) : null;
      previewBox.appendChild(el('div', { class: 'who' }, [el('span', { class: 'dot', style: c.color }), c.name]));
      if (m) previewBox.appendChild(el('img', { src: imgSrc(m.file), alt: m.name }));
      previewBox.appendChild(el('p', { text: (d.text || '') + (d.link ? '\n\n' + d.link : '') || 'Your post shows here.' }));
    }
    prev();
    var who = p ? null : field('Client', el('select', { id: 'post-client', onchange: function (e) { var nc = client(e.target.value); d.client = nc.id; d.targets = nc.accounts.map(function (a) { return a.id; }); d.image = ''; render(); } }, S.clients.map(function (x) { return el('option', { value: x.id, text: x.name, selected: x.id === d.client }); })));
    var accts = el('fieldset', {}, [el('legend', { text: 'Post to' })].concat(c.accounts.length ? c.accounts.map(function (a) {
      var box = el('input', { type: 'checkbox', id: 'acct-' + a.id, checked: d.targets.indexOf(a.id) >= 0, disabled: gone, onchange: function () { d.targets = box.checked ? d.targets.concat([a.id]) : d.targets.filter(function (t) { return t !== a.id; }); counts(); } });
      return check(el('span', {}, [plat(a.platform), ' ' + S.platforms[a.platform].name + ' · ' + a.name + ' ', el('span', { class: 'hint', text: a.mode === 'api' ? 'publishes itself' : 'you post it by hand' })]), box);
    }) : [el('p', { class: 'meta' }, ['No accounts yet. ', el('a', { href: '#/client/' + c.id, text: 'Add ' + c.name + '\'s accounts' })])]));
    var date = el('input', { type: 'date', id: 'post-date', value: d.date, disabled: gone, onchange: function () { d.date = date.value; } });
    var time = el('input', { type: 'time', id: 'post-time', value: d.time, disabled: gone, onchange: function () { d.time = time.value; } });
    var link = el('input', { id: 'post-link', value: d.link, disabled: gone, placeholder: 'https://', oninput: function () { d.link = link.value; counts(); prev(); } });
    var imgs = S.media.filter(function (m) { return m.client === c.id; });
    var thumbs = el('div', { class: 'thumbs', role: 'group', 'aria-label': 'Image' }, [el('button', { type: 'button', class: 'thumb' + (d.image ? '' : ' on'), 'aria-pressed': String(!d.image), disabled: gone, text: 'No image', onclick: function () { d.image = ''; render(); } })].concat(imgs.map(function (m) {
      return el('button', { type: 'button', class: 'thumb' + (d.image === m.id ? ' on' : ''), 'aria-pressed': String(d.image === m.id), disabled: gone, title: m.name, onclick: function () { d.image = m.id; render(); } }, [el('img', { src: imgSrc(m.file), alt: m.name })]);
    })));
    var snips = c.snippets.length && !gone ? el('div', { class: 'inline' }, ['Add saved text:'].concat(c.snippets.map(function (s) { return el('button', { type: 'button', class: 'btn small', text: s.title, onclick: function () { d.text = (d.text ? d.text.replace(/\s+$/, '') + '\n\n' : '') + s.text; render(); } }); }))) : null;
    var body = function () { return { client: d.client, targets: d.targets, date: d.date, time: d.time, text: d.text, link: d.link, image: d.image || null }; };
    function save(then) { return act('POST', p ? '/api/posts/' + p.id : '/api/posts', body(), then); }
    var acts = [];
    if (!p) acts.push(el('button', { class: 'btn primary', type: 'submit', text: c.needsApproval ? 'Save as a draft' : 'Schedule' }));
    else if (!gone && p.status !== 'published') acts.push(el('button', { class: 'btn primary', type: 'submit', text: 'Save' }));
    if (p && c.needsApproval && ['draft', 'changes'].indexOf(p.status) >= 0) acts.push(el('button', { class: 'btn', type: 'button', text: 'Send for approval', onclick: async function () { if (await save(function () { return ''; })) act('POST', '/api/clients/' + c.id + '/send', { posts: [p.id] }); } }));
    if (p && ['draft', 'changes', 'pending', 'missed'].indexOf(p.status) >= 0 && p.at > nowMs()) acts.push(el('button', { class: 'btn', type: 'button', text: 'Approve it yourself', onclick: function () { act('POST', '/api/posts/' + p.id + '/approve', {}); } }));
    if (p && p.status === 'approved') acts.push(el('button', { class: 'btn', type: 'button', text: 'Post now', onclick: function () { act('POST', '/api/posts/' + p.id + '/now', {}); } }));
    if (p && p.status === 'failed') acts.push(el('button', { class: 'btn', type: 'button', text: 'Try again', onclick: function () { act('POST', '/api/posts/' + p.id + '/retry', {}); } }));
    if (p && ['published', 'due'].indexOf(p.status) < 0) acts.push(el('button', { class: 'btn danger', type: 'button', text: 'Delete', onclick: function () { if (confirm('Delete this post? It can\'t be brought back.')) act('DELETE', '/api/posts/' + p.id, undefined).then(function (r) { if (r) location.hash = '#/'; }); } }));
    var note = null;
    if (p && p.status === 'approved' && c.needsApproval) note = 'If you change it, it goes back to being a draft and needs ' + (c.contact || c.name) + '\'s yes again.';
    if (p && p.status === 'missed') note = 'Its time came before it was approved. Give it a new time and send it again, or delete it.';
    if (p && p.status === 'pending') note = 'Waiting for ' + (c.contact || c.name) + ' on the approval link. If it isn\'t approved by its time, it isn\'t published.';
    var form = el('form', { class: 'card stack wide', onsubmit: async function (e) { e.preventDefault(); var r = await save(); if (r && !p && r.post) { ui.draftKey = null; location.hash = '#/post/' + r.post; } } }, [
      who, accts, el('div', { class: 'two-col' }, [field('Date', date), field('Time', time, S.settings.tz)]),
      field('The post', text), countBox, snips, field('Link', link, 'Optional. Facebook shows it as a preview. Elsewhere it goes after the text.'), el('div', {}, [el('b', { class: 'lbl', text: 'Image' }), el('p', { class: 'hint', text: 'Instagram and Pinterest need one. Add images in the library.' }), thumbs]),
      note ? el('p', { class: 'note', text: note }) : null, el('div', { class: 'acts' }, acts),
    ]);
    var side = el('div', { class: 'stack' }, [el('div', { class: 'card stack' }, [el('h2', { text: 'Preview' }), previewBox])]);
    if (p) {
      side.appendChild(el('div', { class: 'card stack' }, [el('div', { class: 'row' }, [el('h2', { text: 'Where it went' }), pill(p.status)])].concat(p.accounts.map(function (a) {
        var r = a.result;
        return el('div', { class: 'results' }, [el('div', {}, [plat(a.platform), a.name, r ? el('span', { class: 'st ' + (r.status === 'posted' ? 'published' : r.status), text: { published: 'Published', posted: 'Posted by hand', due: 'Post by hand', failed: 'Didn\'t publish' }[r.status] }) : null,
          r && r.status === 'due' ? el('button', { class: 'btn small', type: 'button', text: 'I posted it', onclick: function () { act('POST', '/api/posts/' + p.id + '/posted', { account: a.id }); } }) : null]),
          r && r.error ? el('p', { class: 'error-box', text: r.error }) : null]);
      })).concat(p.status === 'due' ? [el('div', { class: 'acts' }, [el('button', { class: 'btn small', type: 'button', text: 'Copy the text', onclick: function () { navigator.clipboard.writeText((p.text || '') + (p.link ? '\n\n' + p.link : '')).then(function () { toast('Copied.'); }, function () { toast('Your browser didn\'t allow copying. Select the text instead.'); }); } }), p.imageFile ? el('a', { class: 'btn small', href: imgSrc(p.imageFile), download: p.imageFile, text: 'Download the image' }) : null])] : [])));
      var cm = el('textarea', { id: 'comment-text', rows: 2, placeholder: 'A note for your team or your client' });
      side.appendChild(el('div', { class: 'card stack' }, [el('h2', { text: 'Comments' }), p.comments.length ? el('div', { class: 'comments' }, p.comments.map(function (x) { return el('div', { class: 'c' + (x.client ? ' client' : '') }, [el('b', { text: (x.by === 'you' ? 'You' : x.by) + ': ' }), x.text, el('span', { class: 'meta', text: ' · ' + ago(x.at) })]); })) : el('p', { class: 'meta', text: 'None yet. Your client sees these on the approval link.' }),
        cm, el('div', {}, [el('button', { class: 'btn small', type: 'button', text: 'Add comment', onclick: function () { act('POST', '/api/posts/' + p.id + '/comment', { text: cm.value }); } })])]));
      side.appendChild(el('div', { class: 'card' }, [el('h2', { text: 'History' }), el('ul', { class: 'history' }, p.history.slice().reverse().map(function (h) { return el('li', { text: ago(h.at) + ': ' + h.what }); }))]));
    }
    return el('div', {}, [head(p ? c.name + ', ' + p.when : 'New post', [el('a', { class: 'btn', href: '#/', text: 'Back to the calendar' })]), el('div', { class: 'editor' }, [form, side])]);
  }

  /* ------------------------------------------------------------ clients */
  function clientsPage() {
    var name = el('input', { id: 'new-client', placeholder: 'Such as Harbour Coffee' }), contact = el('input', { id: 'new-contact', placeholder: 'Who approves their posts' });
    return el('div', {}, [head('Clients'),
      S.clients.length ? el('div', { class: 'client-list' }, S.clients.map(function (c) {
        var next = S.posts.find(function (p) { return p.client === c.id && p.at > nowMs(); });
        return el('a', { href: '#/client/' + c.id, style: c.color }, [el('b', { text: c.name }), el('span', { class: 'meta', text: c.accounts.map(function (a) { return S.platforms[a.platform].name; }).join(', ') || 'No accounts yet' }),
          el('span', { text: c.needsApproval ? (c.waiting ? c.waiting + ' waiting for ' + (c.contact || 'their') + (c.contact ? '\'s' : '') + ' approval' : 'Nothing waiting for approval') : 'Posts go out without approval' }), el('span', { class: 'meta', text: next ? 'Next: ' + next.when : 'Nothing scheduled' })]);
      })) : el('p', { class: 'card', text: 'No clients yet.' }),
      el('form', { class: 'card stack', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/clients', { name: name.value, contact: contact.value }).then(function (r) { if (r) location.hash = '#/client/' + r.client; }); } }, [el('h2', { text: 'Add a client' }), el('div', { class: 'two-col' }, [field('Name', name), field('Contact', contact)]), el('div', {}, [el('button', { class: 'btn primary', type: 'submit', text: 'Add client' })])]),
    ]);
  }
  function linkBox(url, which, c) {
    return el('div', { class: 'linkbox' }, [el('code', { text: full(url) }),
      el('button', { class: 'btn small', type: 'button', text: 'Copy', onclick: function () { navigator.clipboard.writeText(full(url)).then(function () { toast('Copied.'); }, function () { toast('Your browser didn\'t allow copying. Select the link instead.'); }); } }),
      DEMO ? null : el('a', { class: 'btn small', href: full(url), target: '_blank', rel: 'noopener', text: 'Open' }),
      el('button', { class: 'btn small', type: 'button', text: 'Make a new link', onclick: function () { if (confirm('Make a new link? The old one stops working.')) act('POST', '/api/clients/' + c.id + '/link', { which: which }); } })]);
  }
  function clientPage(c) {
    var waiting = S.posts.filter(function (p) { return p.client === c.id && ['draft', 'changes'].indexOf(p.status) >= 0 && p.at > nowMs(); });
    var name = el('input', { id: 'cl-name', value: c.name }), contact = el('input', { id: 'cl-contact', value: c.contact || '' }), color = el('input', { type: 'color', id: 'cl-color', value: c.color });
    var needs = el('input', { type: 'checkbox', id: 'cl-needs', checked: c.needsApproval }), edits = el('input', { type: 'checkbox', id: 'cl-edits', checked: c.allowEdits });
    var approval = el('div', { class: 'card stack wide' }, [el('h2', { text: 'Approval link' }),
      c.needsApproval ? el('p', { text: 'Send this to ' + (c.contact || c.name) + '. They see the posts waiting for them and approve each one, or say what to change. No account or password, and nothing goes out without their yes.' }) : el('p', { class: 'note', text: 'Posts for ' + c.name + ' go out without approval. Turn approval on below to use the link.' }),
      linkBox(c.approvalUrl, 'approval', c),
      el('div', { class: 'acts' }, [waiting.length ? el('button', { class: 'btn primary', type: 'button', text: 'Send ' + waiting.length + ' draft' + (waiting.length === 1 ? '' : 's') + ' for approval', onclick: function () { act('POST', '/api/clients/' + c.id + '/send', {}); } }) : el('span', { class: 'meta', text: 'No upcoming drafts to send. ' + (c.waiting ? c.waiting + ' waiting for approval.' : '') }),
        DEMO ? el('button', { class: 'btn', type: 'button', text: ui.sees === c.id ? 'Hide what ' + (c.contact || c.name) + ' sees' : 'See what ' + (c.contact || c.name) + ' sees', onclick: async function () { if (ui.sees === c.id) { ui.sees = null; render(); return; } ui.sees = c.id; ui.seesData = await call('GET', '/api/demo/approval/' + c.id); render(); } }) : null])]);
    if (DEMO && ui.sees === c.id && ui.seesData) approval.appendChild(seesPanel(c, ui.seesData));
    var plats = el('select', { id: 'ac-platform' }, Object.keys(S.platforms).map(function (k) { return el('option', { value: k, text: S.platforms[k].name }); }));
    var pageId = el('input', { id: 'ac-page', placeholder: 'Such as 104558822013401' }), token = el('input', { id: 'ac-token', type: 'password', autocomplete: 'off', placeholder: 'Leave empty to post it by hand' }), acName = el('input', { id: 'ac-name', placeholder: 'The account\'s name or handle' }), both = el('input', { type: 'checkbox', id: 'ac-both', checked: true });
    var snipRows = (c.snippets || []).map(snipRow);
    var snipList = el('div', { class: 'stack' }, snipRows.map(function (r) { return r.node; }));
    var csv = el('textarea', { id: 'cl-csv', rows: 5, placeholder: 'date,time,platforms,text,link,image\n2027-01-04,09:00,facebook;instagram,"New year, new menu.",,Winter menu' });
    var file = el('input', { type: 'file', accept: '.csv,text/csv', onchange: function () { var f = file.files[0]; if (!f) return; f.text().then(function (t) { csv.value = t; }); } });
    return el('div', {}, [head(c.name, [el('a', { class: 'btn primary', href: '#/new?client=' + c.id, text: 'New post' }), el('button', { class: 'btn danger', type: 'button', text: 'Remove client', onclick: function () { if (confirm('Remove ' + c.name + ', with their posts and images? Nothing on their accounts changes.')) act('DELETE', '/api/clients/' + c.id, undefined).then(function (r) { if (r) location.hash = '#/clients'; }); } })]),
      approval,
      el('form', { class: 'card stack wide', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/clients/' + c.id, { name: name.value, contact: contact.value, color: color.value, needsApproval: needs.checked, allowEdits: edits.checked }); } }, [el('h2', { text: 'About ' + c.name }),
        el('div', { class: 'two-col' }, [field('Name', name), field('Contact', contact, 'Who approves their posts')]), field('Colour on the calendar', color),
        check('Posts need their approval before they go out', needs), check('They can edit the words when they approve', edits),
        el('div', {}, [el('button', { class: 'btn', type: 'submit', text: 'Save' })])]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Accounts' }),
        c.accounts.length ? el('ul', { class: 'plain' }, c.accounts.map(function (a) { return el('li', { class: 'row' }, [el('span', {}, [plat(a.platform), ' ' + S.platforms[a.platform].name + ' · ' + a.name + ' ', el('span', { class: 'hint', text: a.mode === 'api' ? 'publishes itself' : 'you post it by hand' })]), el('button', { class: 'btn small danger', type: 'button', text: 'Remove', onclick: function () { act('DELETE', '/api/clients/' + c.id + '/accounts/' + a.id, undefined); } })]); })) : el('p', { class: 'meta', text: 'None yet.' }),
        el('form', { class: 'stack', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/clients/' + c.id + '/accounts', { platform: plats.value, pageId: pageId.value, token: token.value, name: acName.value, both: both.checked }, function (r) { token.value = ''; return r.message; }); } }, [
          el('h3', { text: 'Add an account' }),
          el('p', { class: 'meta', text: 'Facebook Pages and Instagram business accounts publish by themselves with a Page access token (see the README for the permissions). Everything else, and Facebook or Instagram without a token, is posted by hand: Clocktower reminds you at the time and gives you the words and the image.' }),
          el('div', { class: 'two-col' }, [field('Platform', plats), field('Name or handle', acName, 'For accounts you post by hand')]),
          el('div', { class: 'two-col' }, [field('Facebook Page ID', pageId, 'For Facebook and Instagram'), field('Page access token', token)]),
          check('With a Facebook Page, also add the Instagram account linked to it', both),
          el('div', {}, [el('button', { class: 'btn', type: 'submit', text: 'Add account' })])])]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Saved text' }), el('p', { class: 'meta', text: 'Hashtags, sign-offs and anything you add to their posts often. They show as buttons in the post editor.' }), snipList,
        el('div', { class: 'acts' }, [el('button', { class: 'btn small', type: 'button', text: 'Add saved text', onclick: function () { var r = snipRow({}); snipRows.push(r); snipList.appendChild(r.node); } }), el('button', { class: 'btn', type: 'button', text: 'Save', onclick: function () { act('POST', '/api/clients/' + c.id + '/snippets', { snippets: snipRows.filter(function (r) { return r.alive(); }).map(function (r) { return r.value(); }) }); } })])]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Import posts from a spreadsheet' }), el('p', { class: 'meta', text: 'A CSV with the columns date, time, platforms and text, and optionally link and image (the name of an image in the library). Platforms are names like facebook;instagram. Posts come in as drafts.' }), file, csv,
        el('div', {}, [el('button', { class: 'btn', type: 'button', text: 'Import', onclick: function () { act('POST', '/api/clients/' + c.id + '/import', { csv: csv.value }); } })])]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Monthly report link' }), el('p', { text: 'A page ' + (c.contact || c.name) + ' can open any time: what went out each month, and what was approved on time.' }), linkBox(c.reportUrl, 'report', c), el('div', {}, [el('a', { class: 'btn small', href: '#/reports?client=' + c.id, text: 'See the report here' })])]),
    ]);
  }
  function snipRow(s) {
    var title = el('input', { value: s.title || '', placeholder: 'Such as Hashtags' }), text = el('textarea', { rows: 2, value: s.text || '' }), dead = false;
    var node = el('div', { class: 'card stack' }, [field('Name', title), field('Text', text), el('div', {}, [el('button', { class: 'btn small danger', type: 'button', text: 'Remove', onclick: function () { dead = true; node.remove(); } })])]);
    return { node: node, alive: function () { return !dead; }, value: function () { return { id: s.id, title: title.value, text: text.value }; } };
  }
  // What the client sees on their approval link. In the demo it works, so you can try it.
  function seesPanel(c, v) {
    var box = el('div', { class: 'sees' }, [el('p', { class: 'meta', text: 'In the demo, this is the approval page ' + (c.contact || c.name) + ' opens from the link. Try it.' }), el('h2', { text: 'Posts for ' + v.client.name }), el('p', { text: v.posts.length ? v.posts.length + ' waiting for your yes. Nothing goes out without it.' : 'Nothing is waiting for you. Thank you!' })]);
    v.posts.forEach(function (p) {
      var name = el('input', { value: c.contact || '', 'aria-label': 'Your name' }), ask = el('textarea', { rows: 2, 'aria-label': 'What would you like changed?' }), words = c.allowEdits ? el('textarea', { rows: 3, value: p.text, 'aria-label': 'The post' }) : null;
      var send = async function (action) { try { var r = await call('POST', '/api/demo/approval/' + c.id, { post: p.id, action: action, name: name.value, comment: ask.value, text: words ? words.value : undefined }); ui.seesData = r; await call('GET', '/api/state'); toast(r.message); } catch (e) { toast(e.message); } render(); };
      box.appendChild(el('div', { class: 'post' }, [el('b', { text: p.when }), el('span', { class: 'ps' }, p.accounts.map(function (a) { return plat(a.platform); })), p.imageFile ? el('img', { src: imgSrc(p.imageFile), alt: 'The image for this post' }) : null,
        p.comments.length ? el('div', { class: 'comments' }, p.comments.map(function (x) { return el('div', { class: 'c' + (x.client ? ' client' : '') }, [el('b', { text: (x.by === 'you' ? v.agency : x.by) + ': ' }), x.text]); })) : null,
        words || el('p', { class: 'text', text: p.text }), field('Your name', name), el('div', { class: 'acts' }, [el('button', { class: 'btn primary', type: 'button', text: c.allowEdits ? 'Save and approve' : 'Approve', onclick: function () { send('approve'); } })]),
        field('Or ask for changes', ask), el('div', {}, [el('button', { class: 'btn small', type: 'button', text: 'Send to ' + v.agency, onclick: function () { send('changes'); } })])]));
    });
    return box;
  }

  /* ------------------------------------------------------------ library, reports, settings, logs */
  function libraryPage() {
    var who = el('select', { id: 'lib-client' }, S.clients.map(function (c) { return el('option', { value: c.id, text: c.name }); }));
    var name = el('input', { id: 'lib-name', placeholder: 'Such as Winter menu' }), file = el('input', { type: 'file', id: 'lib-file', accept: 'image/jpeg,image/png' });
    return el('div', {}, [head('Library'),
      el('form', { class: 'card stack', onsubmit: function (e) {
        e.preventDefault(); var f = file.files[0]; if (!f) { toast('Choose an image first.'); return; }
        var rd = new FileReader(); rd.onload = function () { act('POST', '/api/clients/' + who.value + '/images', { data: rd.result, name: name.value || f.name.replace(/\.[a-z]+$/i, '') }); }; rd.readAsDataURL(f);
      } }, [el('h2', { text: 'Add an image' }), el('p', { class: 'meta', text: 'JPEG or PNG, up to 5 MB. Instagram only takes JPEG.' }), el('div', { class: 'two-col' }, [field('Client', who), field('Name', name)]), file, el('div', {}, [el('button', { class: 'btn primary', type: 'submit', text: 'Add to the library' })])]),
    ].concat(S.clients.map(function (c) {
      var list = S.media.filter(function (m) { return m.client === c.id; });
      return el('section', { class: 'card' }, [el('h2', {}, [el('span', { class: 'dot', style: c.color }), ' ' + c.name]), list.length ? el('div', { class: 'lib' }, list.map(function (m) {
        var used = S.posts.filter(function (p) { return p.image === m.id; }).length;
        return el('figure', {}, [el('img', { src: imgSrc(m.file), alt: m.name }), el('figcaption', {}, [el('b', { text: m.name }), el('span', { class: 'meta', text: m.type.toUpperCase() + ', ' + Math.max(1, Math.round(m.size / 1024)) + ' KB, in ' + used + ' post' + (used === 1 ? '' : 's') }),
          el('button', { class: 'link', type: 'button', text: 'Remove', onclick: function () { act('DELETE', '/api/images/' + m.id, undefined); } })])]);
      })) : el('p', { class: 'meta', text: 'No images yet.' })]);
    })));
  }
  function reportsPage() {
    var q = route().query;
    var lastMonth = addDays(S.today.slice(0, 8) + '01', -1).slice(0, 7);
    if (!ui.report || (q.get('client') && ui.report.client !== q.get('client'))) ui.report = { client: q.get('client') || (S.clients[0] && S.clients[0].id), month: lastMonth, data: null };
    var R = ui.report;
    if (!R.client) return el('div', {}, [head('Reports'), el('p', { class: 'card', text: 'Add a client first.' })]);
    var who = el('select', { id: 'rep-client', onchange: function () { R.client = who.value; R.data = null; render(); } }, S.clients.map(function (c) { return el('option', { value: c.id, text: c.name, selected: c.id === R.client }); }));
    var month = el('input', { type: 'month', id: 'rep-month', value: R.month, onchange: function () { R.month = month.value; R.data = null; render(); } });
    var out = el('div', {});
    if (!R.data) call('POST', '/api/clients/' + R.client + '/report', { month: R.month }).then(function (r) { R.data = r.report; render(); }, function (e) { toast(e.message); });
    else {
      var r = R.data, c = client(R.client);
      out.appendChild(el('div', { class: 'big-figs' }, [el('div', {}, [el('b', { text: r.published }), el('span', { text: 'posts published' })]), el('div', {}, [el('b', { text: r.approved }), el('span', { text: 'approved' })]), el('div', {}, [el('b', { text: r.onTime }), el('span', { text: 'approved before their time' })]), el('div', {}, [el('b', { text: r.missed }), el('span', { text: 'not approved in time' })])]));
      out.appendChild(el('div', { class: 'card table-wrap' }, [el('h2', { text: r.monthLabel }), r.posts.length ? el('table', {}, [el('thead', {}, [el('tr', {}, [el('th', { text: 'When' }), el('th', { text: 'Where' }), el('th', { text: 'Post' }), el('th', { text: 'Status' })])]), el('tbody', {}, r.posts.map(function (p) { return el('tr', {}, [el('td', { text: p.when }), el('td', { text: p.accounts.join(', ') }), el('td', { text: short(p.text, 90) }), el('td', { text: p.status })]); }))]) : el('p', { class: 'meta', text: 'Nothing this month.' })]));
      out.appendChild(el('div', { class: 'card stack' }, [el('p', { text: c.name + ' can see this on their report link, any month:' }), linkBox(c.reportUrl, 'report', c)]));
    }
    return el('div', {}, [head('Reports'), el('div', { class: 'card inline' }, [field('Client', who), field('Month', month)]), out]);
  }
  function settingsPage() {
    var s = S.settings;
    var agency = el('input', { id: 'set-agency', value: s.agency }), tz = el('input', { id: 'set-tz', value: s.tz }), def = el('input', { type: 'checkbox', id: 'set-default', checked: s.approvalDefault });
    return el('div', {}, [head('Settings'),
      el('form', { class: 'card stack', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/settings', { agency: agency.value, tz: tz.value, approvalDefault: def.checked }); } }, [
        field('Your agency\'s name', agency, 'Your clients see it on their links'), field('Time zone', tz, 'Posts go out at these times. Such as America/Toronto or Europe/London.'),
        check('New clients need to approve their posts', def), el('div', {}, [el('button', { class: 'btn primary', type: 'submit', text: 'Save' })])]),
      el('div', { class: 'card stack' }, [el('h2', { text: 'Links and images' }), el('p', { text: S.publicUrl ? 'Client links and images use ' + S.publicUrl + '.' : 'Set CLOCKTOWER_PUBLIC_URL to your Clocktower\'s public address. Client links use it, and Instagram needs it to fetch images.' })]),
    ]);
  }
  function logsPage() {
    return el('div', {}, [head('Logs', [el('button', { class: 'btn', type: 'button', text: 'Check now', onclick: function () { act('POST', '/api/tick', {}); } })]), el('div', { class: 'card table-wrap' }, [S.logs.length ? el('table', {}, [el('tbody', {}, S.logs.map(function (l) { return el('tr', {}, [el('td', { class: 'meta', text: ago(l.at) }), el('td', { class: l.level === 'warn' ? 'bad-text' : '', text: l.text })]); }))]) : el('p', { class: 'meta', text: 'Nothing yet.' })])]);
  }

  function showLogin() { $('shell').hidden = true; $('login').hidden = false; $('login-password').focus(); }
  $('login-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    var res = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Clocktower': '1' }, body: JSON.stringify({ password: $('login-password').value }) });
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok) { $('login-error').textContent = data.error || 'That didn\'t work.'; return; }
    $('login').hidden = true;
    start();
  });
  window.addEventListener('hashchange', function () { render(); $('main').focus(); });
  async function start() {
    try { if (DEMO) await demoSetup(); else await call('GET', '/api/state'); render(); } catch (e) { if (!$('login').hidden) return; toast(e.message); }
  }
  start();
})();
