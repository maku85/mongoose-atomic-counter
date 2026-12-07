import atomicCounter from 'mongoose-atomic-counter';
import { expect, it } from 'vitest';
import { mongoose, useDb } from './helpers.mjs';

const db = useDb(import.meta.url);

it('restarts in a new period, using the injected clock', async () => {
  let now = new Date('2026-12-31T23:30:00Z');
  const s = new mongoose.Schema({ n: Number });
  s.plugin(atomicCounter, { field: 'n', id: 'yearly', resetEvery: 'year', now: () => now });
  const M = db.conn.model('Yearly', s);
  expect((await M.create({})).n).toBe(1);
  expect((await M.create({})).n).toBe(2);
  now = new Date('2027-01-01T00:10:00Z');
  expect((await M.create({})).n).toBe(1);
  expect(await M.currentCounterValue('yearly')).toBe(1);
});

it('uses the timezone to pick the period', async () => {
  let now = new Date('2026-03-01T03:00:00Z'); // still Feb 28 in New York
  const s = new mongoose.Schema({ n: Number });
  s.plugin(atomicCounter, {
    field: 'n',
    id: 'monthly',
    resetEvery: 'month',
    timezone: 'America/New_York',
    now: () => now,
  });
  const M = db.conn.model('Monthly', s);
  expect((await M.create({})).n).toBe(1);
  now = new Date('2026-03-01T04:00:00Z'); // still Feb 28, 23:00 in New York
  expect((await M.create({})).n).toBe(2);
  now = new Date('2026-03-01T06:00:00Z'); // March 1 in New York
  expect((await M.create({})).n).toBe(1);
  const keys = await db.conn.collection('counters').distinct('_id', { _id: /^monthly/ });
  expect(keys.sort()).toEqual(['monthly|2026-02', 'monthly|2026-03']);
});

it('daily reset', async () => {
  let now = new Date('2026-05-05T10:00:00Z');
  const s = new mongoose.Schema({ n: Number });
  s.plugin(atomicCounter, { field: 'n', id: 'daily', resetEvery: 'day', now: () => now });
  const M = db.conn.model('Daily', s);
  await M.create({});
  now = new Date('2026-05-06T00:00:00Z');
  expect((await M.create({})).n).toBe(1);
});
