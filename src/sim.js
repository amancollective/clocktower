// The demo: a small agency with five clients, a week of posts, approvals done from the link,
// one asking for changes and one that wasn't approved in time. Used by the in-browser demo on
// GitHub Pages, the tests and the screenshots. All made up, and nothing is posted.
import { DEMO_IMAGES } from './images.js';

export const DEMO_NOW = Date.parse('2026-12-16T15:05:00Z'); // a Wednesday, 10:05 in Toronto
const T = (iso) => Date.parse(iso);

export async function demoSetup(c, clock) {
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
