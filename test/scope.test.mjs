import atomicCounter from 'mongoose-atomic-counter';
import { expect, it } from 'vitest';
import { mongoose, useDb } from './helpers.mjs';

const db = useDb(import.meta.url);

it('keeps an independent sequence per scope value, ObjectIds included', async () => {
  const s = new mongoose.Schema({ n: Number, company: mongoose.Schema.Types.ObjectId, meta: { year: Number } });
  s.plugin(atomicCounter, { field: 'n', id: 'inv', scope: ['company', 'meta.year'] });
  const M = db.conn.model('Scoped', s);
  const a = new mongoose.Types.ObjectId();
  const b = new mongoose.Types.ObjectId();
  const out = [];
  for (const [company, year] of [
    [a, 1],
    [a, 1],
    [b, 1],
    [a, 2],
    [b, 1],
  ]) {
    out.push((await M.create({ company, meta: { year } })).n);
  }
  expect(out).toEqual([1, 2, 1, 1, 2]);
  expect(await M.currentCounterValue('inv', { company: a, meta: { year: 1 } })).toBe(2);
  const keys = await db.conn.collection('counters').distinct('_id');
  expect(keys).toContain(`inv|company=${a}|meta.year=1`);
});

it('throws a clear error when a scope value is missing', async () => {
  const s = new mongoose.Schema({ n: Number, company: String });
  s.plugin(atomicCounter, { field: 'n', id: 'inv2', scope: ['company'] });
  const M = db.conn.model('ScopedMissing', s);
  await expect(M.create({})).rejects.toThrow(/needs a value for scope field "company"/);
  await expect(M.insertMany([{ company: 'x' }, {}])).rejects.toThrow(/scope field "company"/);
  expect(await M.countDocuments()).toBe(0);
});
