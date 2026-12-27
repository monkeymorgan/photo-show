// Which photos to show. Dates are local times written like 2026-04-04T11:11:59, so they compare as text.
const two = n => String(n).padStart(2, '0');
export const iso = d => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;

/** The moment n units before now. 31 March minus one month is the last day of February. */
export function back(now, n, unit) {
  const d = new Date(now);
  if (unit === 'days') d.setDate(d.getDate() - n);
  else if (unit === 'weeks') d.setDate(d.getDate() - 7 * n);
  else {
    const day = d.getDate();
    d.setDate(1);
    d.setMonth(d.getMonth() - n * (unit === 'years' ? 12 : 1));
    d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  }
  return d;
}

/** Days between a date's anniversary and today, the short way round the year. */
function daysFromAnniversary(taken, now) {
  const [y, m, d] = taken.slice(0, 10).split('-').map(Number);
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.min(...[-1, 0, 1].map(k => Math.abs(Date.UTC(now.getFullYear() + k, m - 1, d) - today) / 864e5));
}

/** A test for one time setting: all, last (n, unit), day, week, calendar (years, months) or range (from, to). */
export function timeTest(t, now = new Date()) {
  const year = String(now.getFullYear()), end = iso(now);
  if (t.mode === 'last') {
    const start = iso(back(now, t.n, t.unit));
    return p => p.taken >= start && p.taken <= end;
  }
  if (t.mode === 'day') return p => p.taken.slice(5, 10) === end.slice(5, 10) && p.taken.slice(0, 4) < year;
  if (t.mode === 'week') {
    const recent = iso(back(now, 30, 'days'));
    return p => p.taken < recent && daysFromAnniversary(p.taken, now) <= 3;
  }
  if (t.mode === 'calendar') return p => (!t.years.length || t.years.includes(p.taken.slice(0, 4))) && (!t.months.length || t.months.includes(p.taken.slice(5, 7)));
  if (t.mode === 'range') return p => (!t.from || p.taken.slice(0, 10) >= t.from) && (!t.to || p.taken.slice(0, 10) <= t.to);
  return () => true;
}

/** Empty lists mean "everything". `skip` leaves one part out, for the counts beside its own choices. */
export function choose(photos, f, now = new Date(), skip = '') {
  const inTime = skip === 'time' ? () => true : timeTest(f.time, now);
  return photos.filter(p =>
    (skip === 'sources' || !f.sources.length || f.sources.includes(p.source)) &&
    (skip === 'kind' || f.kind === 'all' || p.kind === f.kind) &&
    (skip === 'tags' || (f.untagged ? !p.tags.length : !f.tags.length || f.tags.some(t => p.tags.includes(t)))) &&
    inTime(p));
}

export function order(photos, how, random = Math.random) {
  const a = [...photos];
  if (how === 'shuffle') {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  a.sort((x, y) => x.taken < y.taken ? -1 : x.taken > y.taken ? 1 : x.rel < y.rel ? -1 : 1);
  return how === 'newest' ? a.reverse() : a;
}

/** "8 months ago", in whole calendar units. */
export function ago(taken, now = new Date()) {
  const say = (n, u) => `${n} ${u}${n === 1 ? '' : 's'} ago`;
  let months = (now.getFullYear() - +taken.slice(0, 4)) * 12 + now.getMonth() + 1 - +taken.slice(5, 7);
  if (taken.slice(8) > iso(now).slice(8)) months--;
  if (months >= 12) return say(Math.floor(months / 12), 'year');
  if (months >= 1) return say(months, 'month');
  const [y, m, d] = taken.slice(0, 10).split('-').map(Number);
  const days = Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.UTC(y, m - 1, d)) / 864e5);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : say(days, 'day');
}
