import atomicCounter from 'mongoose-atomic-counter';
import { describe, expect, it } from 'vitest';
import { mongoose, useDb } from './helpers.mjs';

const db = useDb(import.meta.url);

describe('sequential saves', () => {
  it('issues 1, 2, 3 by default', async () => {
    const s = new mongoose.Schema({ n: Number, name: String });
    s.plugin(atomicCounter, { field: 'n' });
    const M = db.conn.model('Basic', s);
    const values = [];
    for (let i = 0; i < 3; i++) values.push((await M.create({ name: `x${i}` })).n);
    expect(values).toEqual([1, 2, 3]);
    expect(await M.currentCounterValue('Basic_n')).toBe(3);
  });

  it('honours start and step', async () => {
    const s = new mongoose.Schema({ n: Number });
    s.plugin(atomicCounter, { field: 'n', start: 100, step: 10 });
    const M = db.conn.model('StartStep', s);
    const values = [];
    for (let i = 0; i < 3; i++) values.push((await M.create({})).n);
    expect(values).toEqual([100, 110, 120]);
    expect(await M.currentCounterValue('StartStep_n')).toBe(120);
  });

  it('never overwrites a value set by the user', async () => {
    const s = new mongoose.Schema({ n: Number });
    s.plugin(atomicCounter, { field: 'n', id: 'keep' });
    const M = db.conn.model('Keep', s);
    expect((await M.create({ n: 42 })).n).toBe(42);
    expect(await M.currentCounterValue('keep')).toBeNull();
    const doc = await M.create({});
    expect(doc.n).toBe(1);
    doc.n = 7;
    await doc.save(); // not new: no reassignment
    expect((await M.findById(doc._id)).n).toBe(7);
  });

  it('supports several counters on one schema', async () => {
    const s = new mongoose.Schema({ a: Number, b: Number });
    s.plugin(atomicCounter, { field: 'a' });
    s.plugin(atomicCounter, { field: 'b', id: 'b_counter', start: 500 });
    const M = db.conn.model('Multi', s);
    const d1 = await M.create({});
    const d2 = await M.create({});
    expect([d1.a, d1.b, d2.a, d2.b]).toEqual([1, 500, 2, 501]);
  });

  it('rejects bad options and unknown ids', async () => {
    const s = () => new mongoose.Schema({ n: Number, c: String });
    expect(() => s().plugin(atomicCounter, {})).toThrow(/field/);
    expect(() => s().plugin(atomicCounter, { field: 'n', scope: ['c'] })).toThrow(/id/);
    expect(() => s().plugin(atomicCounter, { field: 'n', step: 0 })).toThrow(/step/);
    expect(() => s().plugin(atomicCounter, { field: 'n', resetEvery: 'week' })).toThrow(/resetEvery/);
    expect(() => s().plugin(atomicCounter, { field: 'n', timezone: 'Nowhere/City' })).toThrow();
    const sc = s();
    sc.plugin(atomicCounter, { field: 'n' });
    expect(() => sc.plugin(atomicCounter, { field: 'n' })).toThrow(/already/);
    const M = db.conn.model('Unknown', sc);
    await expect(M.nextCounterValue('nope')).rejects.toThrow(/unknown counter "nope"/);
  });
});

it('can number _id itself', async () => {
  const s = new mongoose.Schema({ _id: Number, name: String });
  s.plugin(atomicCounter, { field: '_id' });
  const M = db.conn.model('NumId', s);
  expect((await M.create({ name: 'a' }))._id).toBe(1);
  expect((await M.insertMany([{ name: 'b' }]))[0]._id).toBe(2);
});

it('works with required: true on the counter field, and without validation', async () => {
  const s = new mongoose.Schema({ n: { type: Number, required: true }, t: { type: String, required: true } });
  s.plugin(atomicCounter, { field: 'n', id: 'req', format: { field: 't', prefix: 'R' } });
  const M = db.conn.model('Req', s);
  const a = await M.create({});
  expect([a.n, a.t]).toEqual([1, 'R1']);
  const b = new M({});
  await b.save({ validateBeforeSave: false });
  expect(b.n).toBe(2);
  const c = new M({});
  await c.validate(); // assigns here...
  await c.save(); // ...and not again
  expect(c.n).toBe(3);
  expect((await M.insertMany([{}]))[0].n).toBe(4);
  expect(await M.currentCounterValue('req')).toBe(4);
});
