import test from 'node:test';
import assert from 'node:assert/strict';
import { ago, back, choose, iso, order } from '../static/filter.js';
const now = new Date(2026, 11, 27, 12, 0, 0);
const photo = (taken, source = 'A', more = {}) => ({ id: taken + source, rel: taken + source, taken, source, kind: 'photo', tags: [], ...more });
const f = more => ({ time: { mode: 'all' }, sources: [], tags: [], untagged: false, kind: 'all', ...more });
const pick = (photos, more) => choose(photos, f(more), now).map(p => p.taken.slice(0, 10));

test('going back clamps to the end of a short month', () => {
  assert.equal(iso(back(new Date(2026, 2, 31, 9), 1, 'months')).slice(0, 10), '2026-02-28');
  assert.equal(iso(back(new Date(2024, 1, 29, 9), 1, 'years')).slice(0, 10), '2023-02-28');
  assert.equal(iso(back(now, 2, 'weeks')).slice(0, 10), '2026-12-13');
});
test('relative time', () => {
  const p = [photo('2026-12-27T13:00:00'), photo('2026-12-20T12:00:00'), photo('2026-12-20T11:59:59', 'B'), photo('2026-10-01T10:00:00')];
  assert.deepEqual(pick(p, { time: { mode: 'last', n: 7, unit: 'days' } }), ['2026-12-20']);
  assert.equal(pick(p, { time: { mode: 'last', n: 3, unit: 'months' } }).length, 3);
});
test('on this day and this week in past years', () => {
  const p = ['2026-12-27T08:00:00', '2025-12-27T08:00:00', '2024-12-30T08:00:00', '2024-12-31T08:00:00'].map(t => photo(t));
  assert.deepEqual(pick(p, { time: { mode: 'day' } }), ['2025-12-27']);
  assert.deepEqual(pick(p, { time: { mode: 'week' } }), ['2025-12-27', '2024-12-30']);
  const newYear = choose([photo('2024-12-31T08:00:00')], f({ time: { mode: 'week' } }), new Date(2026, 0, 2, 12));
  assert.equal(newYear.length, 1);
});
test('years, months, dates, sources and tags combine', () => {
  const p = [photo('2025-04-04T10:00:00'), photo('2026-04-04T10:00:00', 'B', { tags: ['x'] }), photo('2026-05-04T10:00:00', 'B')];
  assert.equal(pick(p, { time: { mode: 'calendar', years: [], months: ['04'] } }).length, 2);
  assert.deepEqual(pick(p, { time: { mode: 'calendar', years: ['2026'], months: ['04'] }, sources: ['B'] }), ['2026-04-04']);
  assert.equal(pick(p, { time: { mode: 'range', from: '2026-04-04', to: '2026-04-04' } }).length, 1);
  assert.equal(pick(p, { untagged: true }).length, 2);
  assert.equal(pick(p, { tags: ['x', 'y'] }).length, 1);
});
test('order', () => {
  const p = [photo('2025-01-01T00:00:00'), photo('2026-01-01T00:00:00'), photo('2024-01-01T00:00:00')];
  assert.deepEqual(order(p, 'newest').map(x => x.taken.slice(0, 4)), ['2026', '2025', '2024']);
  assert.equal(new Set(order(p, 'shuffle')).size, 3);
});
test('ago', () => {
  assert.equal(ago('2026-12-26T23:00:00', now), 'yesterday');
  assert.equal(ago('2026-04-04T10:00:00', now), '8 months ago');
  assert.equal(ago('2025-12-28T10:00:00', now), '11 months ago');
  assert.equal(ago('2025-12-27T10:00:00', now), '1 year ago');
  assert.equal(ago('2026-11-28T10:00:00', now), '29 days ago');
});
