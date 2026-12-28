import { choose, order, ago } from './filter.js';
const $ = id => document.getElementById(id), body = document.body;
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const RELATIVE = [['Any time', { mode: 'all' }], ['Last 7 days', { mode: 'last', n: 7, unit: 'days' }], ['Last 30 days', { mode: 'last', n: 30, unit: 'days' }],
  ['Last 3 months', { mode: 'last', n: 3, unit: 'months' }], ['Last 12 months', { mode: 'last', n: 12, unit: 'months' }],
  ['On this day', { mode: 'day' }], ['This week in past years', { mode: 'week' }]];
const fresh = () => ({ time: { mode: 'all' }, sources: [], tags: [], untagged: false, kind: 'photo', order: 'shuffle', seconds: 6 });
const GUARD = 700;          // after the show moves on by itself, a key pressed this soon was probably meant for the last photo

let all = [], list = [], at = 0, slots = [], playing = true, muted = true, f = fresh();
let timer = 0, slide = null, turn = 0, autoAt = 0, busy = false;
try { f = { ...f, ...JSON.parse(localStorage.filters || '{}') }; } catch { /* start fresh */ }
const cur = () => list[at];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function api(path, data) {
  const r = await fetch('/api/' + path, data === undefined ? {} : { method: 'POST', headers: { 'X-Token': body.dataset.token, 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  const out = await r.json().catch(() => ({ error: 'Photo Show gave no answer.' }));
  if (!r.ok) throw Error(out.error || 'That did not work.');
  return out;
}
let toastTimer;
function toast(text, { img, action } = {}) {
  $('toast').replaceChildren(...(img ? [el('img', { src: img, alt: '' })] : []), text, ...(action ? [el('button', { textContent: action[0], onclick: action[1] })] : []));
  $('toast').classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('on'), action ? 6000 : 3500);
}
// Changes run one after another, each on the photo that was showing when the key was pressed.
let queue = Promise.resolve(), waiting = 0;
const attempt = fn => (...a) => {
  const p = cur();
  if (p && slide?.photo !== p && fn.length) return;            // the next photo is still loading
  waiting++;
  busy = true;
  return queue = queue.then(() => fn(p, ...a)).catch(e => toast(e instanceof TypeError ? 'Photo Show is not running. Start it again, then reload.' : e.message))
    .finally(() => { busy = --waiting > 0; });
};

// --- The show

function fit(s = slide) {
  if (!s) return;
  const p = s.photo;
  for (const m of s.querySelectorAll('.main')) {
    const w = m.naturalWidth || m.videoWidth, h = m.naturalHeight || m.videoHeight;
    if (!w) continue;
    const side = p.rotation % 180 !== 0, k = Math.min(innerWidth / (side ? h : w), innerHeight / (side ? w : h));
    Object.assign(m.style, { width: w * k + 'px', height: h * k + 'px', transform: `translate(-50%,-50%) rotate(${p.rotation}deg)` });
  }
}
const picture = p => new Promise((ok, no) => { const i = el('img', { className: 'main', alt: '', onload: () => ok(i), onerror: no, src: '/media/' + p.id }); });
const film = (src, cls) => new Promise((ok, no) => { const v = el('video', { className: cls, playsInline: true, muted, onloadeddata: () => ok(v), onerror: no, src }); });

async function show(auto = false) {
  const mine = ++turn, p = cur();
  clearTimeout(timer);
  $('progress').firstElementChild.className = '';
  slide?.querySelectorAll('video').forEach(v => v.pause());
  if (!p) return empty();
  const s = el('div', { className: 'slide ' + p.kind + (auto ? '' : ' quick') });
  s.photo = p;
  try {
    const m = await (p.kind === 'video' ? film('/media/' + p.id, 'main') : picture(p));
    if (p.kind === 'photo') s.append(el('div', { className: 'back', style: `background-image:url(/media/${p.id})` }));
    s.append(el('div', { className: 'drift' }, m));
  } catch {
    s.append(el('div', { className: 'broken' }, el('p', { textContent: 'This file can’t be shown here.' }), el('p', { textContent: p.rel })));
  }
  if (mine !== turn) return;
  s.style.setProperty('--for', f.seconds + 2 + 's');
  fit(s);
  $('stage').append(s);
  const old = [...$('stage').children].slice(0, -1);
  s.getBoundingClientRect();
  s.classList.add('on');
  setTimeout(() => old.forEach(o => o.remove()), auto ? 950 : 220);
  slide = s;
  if (auto) autoAt = performance.now();
  const v = s.querySelector('video');
  if (v) { v.onended = () => playing && !busy && !panel() ? go(1, true) : 0; v.play().catch(() => {}); }
  caption();
  wait();
  for (const k of [1, 2, -1]) { const n = list[(at + k + list.length) % list.length]; if (n?.kind === 'photo') new Image().src = '/media/' + n.id; }
}

/** Start this photo's time from the beginning. A video runs to its end instead. */
function wait() {
  clearTimeout(timer);
  const bar = $('progress').firstElementChild;
  bar.className = '';
  body.classList.toggle('playing', playing);
  $('b-play').textContent = playing ? 'Pause' : 'Play';
  if (!playing || panel() || !cur() || !slide) return;
  const v = slide.querySelector('video.main:not(.motion)');
  if (v) { v.ended ? go(1, true) : v.play().catch(() => {}); return; }
  bar.style.setProperty('--for', f.seconds + 's');
  void bar.offsetWidth;
  bar.className = 'run';
  timer = setTimeout(() => busy ? wait() : go(1, true), f.seconds * 1000);
}
function go(step, auto = false) {
  if (!list.length) return;
  at = (at + step + list.length) % list.length;
  show(auto);
}
function setPlaying(on) {
  playing = on;
  const v = slide?.querySelector('video.main:not(.motion)');
  if (!on) v?.pause();
  wait();
}
function caption() {
  const p = cur(), d = new Date(p.taken);
  document.title = p.rel.split('/').pop();
  $('date').textContent = d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  $('where').textContent = [ago(p.taken), d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }), p.source, p.live ? 'Live Photo' : ''].filter(Boolean).join('  ·  ');
  $('tags').replaceChildren(...p.tags.map(t => el('span', { textContent: t })));
}
function empty() {
  slide = null;
  const newest = order(all, 'newest')[0];
  $('stage').replaceChildren(el('div', { className: 'broken' }, el('p', { textContent: all.length ? 'Nothing matches these filters.' : 'No photos were found in this folder.' }),
    ...(newest ? [el('p', { textContent: 'The newest item here is from ' + new Date(newest.taken).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) + '.' })] : [])));
  for (const i of ['date', 'where', 'tags']) $(i).textContent = '';
}

// --- Changing the photo on screen

/** True when the photo changed by itself a moment ago, so this key may have been meant for the one before. */
function tooSoon() {
  if (performance.now() - autoAt > GUARD) return false;
  autoAt = 0;
  setPlaying(false);
  toast('The photo had just changed, so nothing was done. Paused: press again for this one, or ← for the last.');
  return true;
}
function update(photo) {
  const p = all.find(q => q.id === photo.id);
  Object.assign(p, photo);
  if (cur() === p) { caption(); fit(); }
  drawFilters();
}
const remove = attempt(async p => {
  if (!p || !all.includes(p) || tooSoon()) return;            // a second quick D must not take the next photo too
  await api('delete/' + p.id, {});
  all = all.filter(q => q !== p);
  const i = list.indexOf(p);
  list.splice(i, 1);
  if (i < at) at--;
  if (at >= list.length) at = 0;
  toast('Moved to the Bin', { img: p.kind === 'photo' ? $('stage').querySelector('.slide.on img')?.src : '', action: ['Undo (Z)', () => undo()] });
  drawFilters();
  show();
});
const undo = attempt(async () => {
  const { photo } = await api('undo', {});
  all = all.filter(q => q.id !== photo.id).concat(photo);
  list = list.filter(q => q.id !== photo.id);
  list.splice(at, 0, photo);
  drawFilters();
  setPlaying(false);
  toast('Put back');
  show();
});
const setTag = attempt(async (p, name, on) => {
  if (!p || !all.includes(p) || (!panel() && tooSoon())) return;
  on ??= !p.tags.includes(name);
  const out = await api('tag/' + p.id, { tag: name, on });
  slots = out.slots;
  update(out.photo);
  if (panel() === $('tagger')) drawTagger();
  else toast(on ? `Tagged ${name}` : `Removed ${name}`);
});
const rotate = attempt(async (p, right) => {
  if (!p || !all.includes(p) || tooSoon()) return;
  update((await api('rotate/' + p.id, { right })).photo);
});
async function motion() {
  const p = cur(), s = slide;
  if (!p?.live || s?.photo !== p || s.querySelector('.motion')) return;
  try {
    const v = await film('/live/' + p.id, 'main motion');
    if (s !== slide) return;
    clearTimeout(timer);
    s.querySelector('.drift').append(v);
    fit();
    v.classList.add('on');
    v.onended = () => { v.classList.remove('on'); setTimeout(() => v.remove(), 220); if (s === slide) wait(); };
    v.play();
  } catch { toast('The moving part can’t be played here.'); }
}

// --- Panels

const panel = () => document.querySelector('.panel.open');
function toggle(id) {
  const open = panel(), next = id && $(id) !== open ? $(id) : null;
  if (open) { open.classList.remove('open'); open.inert = true; document.activeElement?.blur(); }
  if (next) {
    next.classList.add('open');
    next.inert = false;
    if (id === 'tagger') { $('tag-input').value = ''; drawTagger(); $('tag-input').focus(); }
    if (id === 'filters') drawFilters();
  }
  if (!next || !slide?.querySelector('video')) wait();
}
const chip = (label, count, on, click, key) => {
  const b = el('button', { type: 'button', onclick: click }, ...(key ? [el('kbd', { textContent: key })] : []), label, ...(count === undefined ? [] : [el('small', { textContent: count.toLocaleString('en-GB') })]));
  b.setAttribute('aria-pressed', on);
  if (count === 0 && !on) b.className = 'none';
  return b;
};
const flip = (a, x) => a.includes(x) ? a.filter(y => y !== x) : [...a, x];
const tally = (photos, keys) => { const n = new Map(); for (const p of photos) for (const k of keys(p)) n.set(k, (n.get(k) || 0) + 1); return n; };
const allTags = () => [...tally(all, p => p.tags).entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(t => t[0]);

function drawFilters() {
  const now = new Date(), t = f.time, cal = t.mode === 'calendar' ? t : { mode: 'calendar', years: [], months: [] };
  const byTime = choose(all, f, now, 'time'), count = time => choose(byTime, { ...f, time }, now).length;
  $('summary').textContent = `${describe()}  ·  ${list.length.toLocaleString('en-GB')}`;
  if (panel() !== $('filters')) return;
  const found = choose(all, f, now);
  $('b-copy').textContent = `Copy ${things(found.length, found)} to a new folder…`;
  $('b-copy').hidden = !found.length;
  $('f-relative').replaceChildren(...RELATIVE.map(([label, time]) => chip(label, count(time), same(t, time), () => set({ time }))));
  const calendar = c => set({ time: c.years.length || c.months.length ? c : { mode: 'all' } });
  const years = [...new Set(all.map(p => p.taken.slice(0, 4)))].sort().reverse();
  $('f-years').replaceChildren(...years.map(y => chip(y, count({ ...cal, years: [y] }), cal.years.includes(y), () => calendar({ ...cal, years: flip(cal.years, y) }))));
  $('f-months').replaceChildren(...MONTHS.map((m, i) => { const k = String(i + 1).padStart(2, '0'); return chip(m, undefined, cal.months.includes(k), () => calendar({ ...cal, months: flip(cal.months, k) })); }));
  $('from').value = t.mode === 'range' ? t.from : '';
  $('to').value = t.mode === 'range' ? t.to : '';
  const src = tally(choose(all, f, now, 'sources'), p => [p.source]);
  $('f-sources').replaceChildren(...[...new Set(all.map(p => p.source))].sort().map(s => chip(s, src.get(s) || 0, f.sources.includes(s), () => set({ sources: flip(f.sources, s) }))));
  const rest = choose(all, f, now, 'tags'), tg = tally(rest, p => p.tags);
  $('f-tags').replaceChildren(chip('Untagged', rest.filter(p => !p.tags.length).length, f.untagged, () => set({ untagged: !f.untagged, tags: [] })),
    ...[...new Set([...allTags(), ...f.tags])].map(x => chip(x, tg.get(x) || 0, f.tags.includes(x), () => set({ tags: flip(f.tags, x), untagged: false }))));
  const kinds = tally(choose(all, f, now, 'kind'), p => [p.kind, 'all']);
  $('f-kind').replaceChildren(...[['photo', 'Photos'], ['video', 'Videos'], ['all', 'Both']].map(([k, l]) => chip(l, kinds.get(k) || 0, f.kind === k, () => set({ kind: k }))));
  $('f-order').replaceChildren(...[['shuffle', 'Shuffled'], ['newest', 'Newest first'], ['oldest', 'Oldest first']].map(([k, l]) => chip(l, undefined, f.order === k, () => set({ order: k }))));
  $('f-seconds').replaceChildren(...[3, 6, 10, 20, 60].map(n => chip(n, undefined, f.seconds === n, () => { f.seconds = n; save(); drawFilters(); })));
}
function describe() {
  const t = f.time, day = s => new Date(s + 'T12:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const time = t.mode === 'calendar' ? [t.months.map(m => MONTHS[m - 1]).sort((a, b) => MONTHS.indexOf(a) - MONTHS.indexOf(b)).join(', '), [...t.years].sort().join(', ')].filter(Boolean).join(' ')
    : t.mode === 'range' ? [t.from && 'from ' + day(t.from), t.to && 'to ' + day(t.to)].filter(Boolean).join(' ')
    : RELATIVE.find(r => same(r[1], t))?.[0] || `Last ${t.n} ${t.unit}`;
  return [time, f.sources.join(', ') || 'All sources', f.untagged ? 'Untagged' : f.tags.join(' or '), { video: 'Videos', all: 'Photos and videos' }[f.kind]].filter(Boolean).join('  ·  ');
}
const save = () => { localStorage.filters = JSON.stringify(f); };
/** Apply a filter change. The photo on screen stays if it still matches. */
function set(change) {
  f = { ...f, ...change };
  save();
  const keep = cur();
  list = order(choose(all, f), f.order);
  const i = list.indexOf(keep);
  at = Math.max(i, 0);
  if (i > 0 && f.order === 'shuffle') { [list[0], list[i]] = [list[i], list[0]]; at = 0; }
  drawFilters();
  if (i < 0 || slide?.photo !== keep) show();
}
function drawTagger() {
  const typed = $('tag-input').value.trim().toLowerCase(), p = cur();
  const names = [...new Set([...slots, ...allTags()])].filter(t => t.toLowerCase().includes(typed));
  $('tag-choices').replaceChildren(...names.map(t => chip(t, undefined, p.tags.includes(t), () => setTag(t), slots.indexOf(t) + 1 || '')));
}

// --- Copying what the filters show to a new folder

let copying = [], copyParent = '', watching = 0;
const n2 = n => n.toLocaleString('en-GB');
const things = (n, photos) => n2(n) + ' ' + (photos.every(p => p.kind === 'photo') ? 'photo' : photos.every(p => p.kind === 'video') ? 'video' : 'item') + (n === 1 ? '' : 's');
const copyForm = $('copier').querySelector('form');
async function openCopier() {
  if (panel()) toggle();
  try {
    const { job, parent } = await api('copy');
    copyParent ||= parent;
    if (job?.state === 'copying') { copyView(job); toggle('copier'); return watchCopy(); }
  } catch (e) { return toast(e.message); }
  copying = choose(all, f);                 // the filters as they are now, including tags just added or removed
  if (!copying.length) return toast('Nothing matches these filters, so there is nothing to copy.');
  copyForm.hidden = false;
  $('copy-run').hidden = true;
  $('copy-title').textContent = `Copy ${things(copying.length, copying)}`;
  $('copy-what').textContent = describe();
  $('copy-name').value = (describe().split('  ·  ').filter(x => x !== 'Any time' && x !== 'All sources').join(', ') || 'All photos').slice(0, 100);
  $('copy-parent').textContent = copyParent;
  toggle('copier');
  $('copy-name').select();
}
function copyView(j) {
  const running = j.state === 'copying', name = j.folder.split('/').pop();
  copyForm.hidden = true;
  $('copy-run').hidden = false;
  $('copy-title').textContent = { copying: 'Copying…', done: 'Copied', stopped: 'Stopped', error: 'The copy did not finish' }[j.state];
  $('copy-what').textContent = `To “${name}”`;
  Object.assign($('copy-bar'), { max: j.total, value: j.done + j.failed.length });
  $('copy-status').textContent = [`${n2(j.done)} of ${n2(j.total)} copied.`, j.failed.length ? `${n2(j.failed.length)} could not be copied: ${j.failed.slice(0, 3).join(', ')}${j.failed.length > 3 ? '…' : ''}` : '', j.error || ''].filter(Boolean).join(' ');
  const b = (textContent, onclick, className = '') => el('button', { type: 'button', textContent, onclick, className });
  if ($('copy-buttons').dataset.state === j.state && $('copy-buttons').children.length) return;
  $('copy-buttons').dataset.state = j.state;
  $('copy-buttons').replaceChildren(...(running ? [b('Stop', () => api('copy/stop', {}).catch(e => toast(e.message))), b('Carry on watching', () => toggle())]
    : [b('Close', () => toggle()), b('Show in Finder', () => api('copy/reveal', {}).catch(e => toast(e.message)), 'go')]));
}
async function watchCopy() {
  const mine = ++watching;
  while (mine === watching) {
    let job;
    try { ({ job } = await api('copy')); } catch (e) { return toast(e instanceof TypeError ? 'Photo Show stopped, so the copy may not be finished.' : e.message); }
    if (!job) return;
    copyView(job);
    if (job.state !== 'copying') {
      if (panel() !== $('copier')) toast((job.state === 'done' ? '' : $('copy-title').textContent + '. ') + $('copy-status').textContent, { action: ['Show in Finder', () => api('copy/reveal', {}).catch(e => toast(e.message))] });
      return;
    }
    await new Promise(r => setTimeout(r, 400));
  }
}
copyForm.onsubmit = async e => {
  e.preventDefault();
  const go = copyForm.querySelector('.go');
  if (go.disabled) return;
  go.disabled = true;
  try {
    const { job } = await api('copy', { ids: copying.map(p => p.id), name: $('copy-name').value, parent: copyParent });
    copyView(job);
    watchCopy();
  } catch (e) { toast(e.message); } finally { go.disabled = false; }
};
$('copy-change').onclick = async () => {
  try { const { path } = await api('choose-folder', {}); if (path) $('copy-parent').textContent = copyParent = path; } catch (e) { toast(e.message); }
};
document.querySelector('[data-cancel]').onclick = () => toggle();
$('b-copy').onclick = openCopier;

// --- Keys and buttons

const KEYS = [['Play or pause', 'Space'], ['Back, next', '← →'], ['Move to the Bin', 'D'], ['Undo delete', 'Z'], ['Tag', 'T'], ['Tag with one key', '1 – 9'], ['Rotate right, left', 'R  ⇧R'],
  ['Filters', '/'], ['Shuffle again', 'S'], ['Play Live Photo', 'L'], ['Sound on videos', 'M'], ['Hide the caption', 'I'], ['Full screen', 'F'], ['Show in Finder', 'O'], ['Copy these to a new folder', 'C'], ['Close', 'Esc'], ['This list', '?']];
$('keys').replaceChildren(...KEYS.map(([what, key]) => el('div', {}, el('dt', {}, el('kbd', { textContent: key })), el('dd', { textContent: what }))));
const press = {
  ' ': () => setPlaying(!playing), arrowright: () => go(1), arrowleft: () => go(-1), d: () => remove(), delete: () => remove(), backspace: () => remove(), z: () => undo(), u: () => undo(),
  t: () => { if (cur() && !tooSoon()) toggle('tagger'); }, r: e => rotate(!e.shiftKey), '/': () => toggle('filters'), '?': () => toggle('help'), c: () => openCopier(), l: motion,
  s: () => { set({ order: 'shuffle' }); toast('Shuffled'); }, i: () => body.classList.toggle('bare'), o: attempt(async p => { if (p) await api('reveal/' + p.id, {}); }),
  m: () => { muted = !muted; document.querySelectorAll('video').forEach(v => { v.muted = muted; }); toast(muted ? 'Sound off' : 'Sound on'); },
  f: () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen(),
};
addEventListener('keydown', e => {
  const k = e.key.toLowerCase(), field = e.target.closest('input, select');
  if (k === 'escape' && panel()) { e.preventDefault(); return toggle(); }
  if (field || e.isComposing || e.altKey || (e.metaKey || e.ctrlKey) && k !== 'z') return;
  if (k === ' ' && e.target.closest('button')) return;
  const inPanel = panel(), closes = { '/': 'filters', '?': 'help', t: 'tagger' }[k];
  if (inPanel && !closes) return;             // no deleting or tagging behind an open panel
  if (e.repeat && !k.startsWith('arrow')) return e.preventDefault();      // holding D must not delete a row of photos
  const n = +k;
  if (n >= 1 && n <= 9) { slots[n - 1] ? setTag(slots[n - 1]) : toast(`Key ${n} has no tag yet. Press T to add one.`); return; }
  if (press[k]) { e.preventDefault(); press[k](e); }
});
for (const [id, fn] of Object.entries({ 'b-tag': () => press.t(), 'b-rotate': () => rotate(true), 'b-delete': () => remove(), 'b-help': press['?'], 'b-prev': press.arrowleft, 'b-next': press.arrowright, 'b-play': press[' '], summary: press['/'] }))
  $(id).onclick = e => { e.currentTarget.blur(); fn(); };
document.querySelector('[data-close]').onclick = () => toggle();
$('stage').onclick = () => panel() ? toggle() : 0;
$('stage').ondblclick = press.f;
$('reset').onclick = () => set({ ...fresh(), order: f.order, seconds: f.seconds });
$('f-last').onsubmit = e => { e.preventDefault(); const n = Math.round(+$('last-n').value); if (n > 0) set({ time: { mode: 'last', n, unit: $('last-unit').value } }); };
$('from').onchange = $('to').onchange = () => { const from = $('from').value, to = $('to').value; set({ time: from || to ? { mode: 'range', from, to } : { mode: 'all' } }); };
$('tag-input').oninput = drawTagger;
$('tagger').querySelector('form').onsubmit = async e => {
  e.preventDefault();
  const name = $('tag-input').value.trim();
  if (!name) return toggle();
  $('tag-input').value = '';
  await setTag(name, true);
};
let idle;
const stir = () => { body.classList.remove('idle'); clearTimeout(idle); idle = setTimeout(() => panel() || body.classList.add('idle'), 2500); };
addEventListener('pointermove', stir);
addEventListener('resize', () => fit());

try {
  const lib = await api('photos');
  ({ photos: all, slots } = lib);
  list = order(choose(all, f), f.order);
  drawFilters();
  stir();
  show();
} catch (e) { $('stage').replaceChildren(el('div', { className: 'broken' }, el('p', { textContent: e.message }))); }
