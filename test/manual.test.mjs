import atomicCounter from 'mongoose-atomic-counter';
import { expect, it } from 'vitest';
import { mongoose, useDb } from './helpers.mjs';

const db = useDb(import.meta.url);

it('disableHooks leaves the field alone; setNext and nextCounterValue increment', async () => {
  const s = new mongoose.Schema({ n: Number, team: String });
  s.plugin(atomicCounter, { field: 'n', id: 'man', scope: ['team'], disableHooks: true });
  const M = db.conn.model('Man', s);
  const doc = await M.create({ team: 'a' });
  expect(doc.n).toBeUndefined();
  expect(await M.insertMany([{ team: 'a' }]).then((d) => d[0].n)).toBeUndefined();
  const saved = await doc.setNext('man');
  expect(saved.n).toBe(1);
  expect((await M.findById(doc._id)).n).toBe(1);
  expect(await M.nextCounterValue('man', { team: 'a' })).toBe(2);
  expect(await M.nextCounterValue('man', { team: 'b' })).toBe(1);
  await expect(M.nextCounterValue('man')).rejects.toThrow(/scope field "team"/);
});

it('resetCounter with and without scope, and to a given value', async () => {
  const s = new mongoose.Schema({ n: Number, team: String });
  s.plugin(atomicCounter, { field: 'n', id: 'rs', scope: ['team'], start: 10, step: 5 });
  const M = db.conn.model('Rs', s);
  for (const team of ['a', 'a', 'b', 'b']) await M.create({ team });
  expect(await M.currentCounterValue('rs', { team: 'a' })).toBe(15);

  await M.resetCounter('rs', { team: 'a' });
  expect(await M.currentCounterValue('rs', { team: 'a' })).toBeNull();
  expect(await M.currentCounterValue('rs', { team: 'b' })).toBe(15);
  expect((await M.create({ team: 'a' })).n).toBe(10);

  await M.resetCounter('rs');
  expect(await M.currentCounterValue('rs', { team: 'a' })).toBeNull();
  expect(await M.currentCounterValue('rs', { team: 'b' })).toBeNull();

  await M.resetCounter('rs', { team: 'b' }, 100);
  expect((await M.create({ team: 'b' })).n).toBe(105);
  await expect(M.resetCounter('rs', { team: 'b' }, 101)).rejects.toThrow(RangeError);
});

it('resetCounter does not touch counters whose id shares a prefix', async () => {
  const s = new mongoose.Schema({ a: Number, b: Number });
  s.plugin(atomicCounter, { field: 'a', id: 'pre' });
  s.plugin(atomicCounter, { field: 'b', id: 'prefix' });
  const M = db.conn.model('Pre', s);
  await M.create({});
  await M.resetCounter('pre');
  expect(await M.currentCounterValue('pre')).toBeNull();
  expect(await M.currentCounterValue('prefix')).toBe(1);
});

it('resetCounter on an unscoped counter: a value sets the current key even before first use, a plain reset clears every period', async () => {
  let now = new Date('2026-01-10T00:00:00Z');
  const s = new mongoose.Schema({ a: Number, b: Number });
  s.plugin(atomicCounter, { field: 'a', id: 'fresh' });
  s.plugin(atomicCounter, { field: 'b', id: 'per', resetEvery: 'month', now: () => now });
  const M = db.conn.model('Fresh', s);
  await M.resetCounter('fresh', null, 1000);
  expect((await M.create({})).a).toBe(1001);
  now = new Date('2026-02-10T00:00:00Z');
  await M.create({});
  await M.resetCounter('per'); // every period
  expect(await M.currentCounterValue('per')).toBeNull();
  now = new Date('2026-01-20T00:00:00Z');
  expect(await M.currentCounterValue('per')).toBeNull();
});

it('rejects callbacks loudly instead of never calling them', async () => {
  const s = new mongoose.Schema({ n: Number });
  s.plugin(atomicCounter, { field: 'n', id: 'cb' });
  const M = db.conn.model('Cb', s);
  const doc = await M.create({});
  const cb = () => {};
  await expect(doc.setNext('cb', cb)).rejects.toThrow(/setNext\(\) does not take a callback/);
  await expect(M.resetCounter('cb', cb)).rejects.toThrow(/resetCounter\(\) does not take a callback/);
  await expect(M.resetCounter('cb', null, undefined, cb)).rejects.toThrow(/callback/);
  await expect(M.nextCounterValue('cb', cb)).rejects.toThrow(/callback/);
  await expect(M.currentCounterValue('cb', {}, cb)).rejects.toThrow(/callback/);
  expect(await M.currentCounterValue('cb')).toBe(1); // nothing was reset or consumed
});

it('reserveCounterValues returns contiguous values in one call', async () => {
  const s = new mongoose.Schema({ n: Number, team: String });
  s.plugin(atomicCounter, { field: 'n', id: 'rsv', scope: ['team'], start: 10, step: 5, disableHooks: true });
  const M = db.conn.model('Rsv', s);
  expect(await M.reserveCounterValues('rsv', { team: 'a' }, 3)).toEqual([10, 15, 20]);
  expect(await M.nextCounterValue('rsv', { team: 'a' })).toBe(25);
  expect(await M.reserveCounterValues('rsv', { team: 'a' }, 1)).toEqual([30]);
  await expect(M.reserveCounterValues('rsv', { team: 'a' }, 0)).rejects.toThrow(RangeError);
  await expect(M.reserveCounterValues('rsv', { team: 'a' }, 2.5)).rejects.toThrow(RangeError);
  expect(await M.currentCounterValue('rsv', { team: 'a' })).toBe(30);
});
