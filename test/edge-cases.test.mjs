import atomicCounter from 'mongoose-atomic-counter';
import { afterEach, describe, expect, it } from 'vitest';
import { mongoose, useDb } from './helpers.mjs';

const db = useDb(import.meta.url);

describe('discriminators', () => {
  it('share the base model counter when id is not set', async () => {
    const s = new mongoose.Schema({ n: Number }, { discriminatorKey: 'kind' });
    s.plugin(atomicCounter, { field: 'n' });
    const Base = db.conn.model('Ev', s);
    const Child = Base.discriminator('EvChild', new mongoose.Schema({ x: String }));
    const a = await Base.create({});
    const b = await Child.create({});
    const [c] = await Child.insertMany([{}]);
    expect([a.n, b.n, c.n]).toEqual([1, 2, 3]);
    expect(await db.conn.collection('counters').distinct('_id', { _id: /^Ev/ })).toEqual(['Ev_n']);
    await b.setNext('Ev_n');
    expect(b.n).toBe(4);
    expect(await Child.currentCounterValue('Ev_n')).toBe(4);
  });
});

describe('option validation', () => {
  const schema = () => new mongoose.Schema({ n: Number, c: String });
  it.each([
    [{ field: 'n', id: 'a|b' }, /`id` must be/],
    [{ field: 'n', id: '' }, /`id` must be/],
    [{ field: 'n', id: 42 }, /`id` must be/],
    [{ field: 'n', start: 1.5 }, /`start` must be an integer/],
    [{ field: 'n', step: -1 }, /`step` must be a positive integer/],
    [{ field: 'n', scope: 'c' }, /`scope` must be an array/],
    [{ field: 'n', format: { prefix: 'X' } }, /`format.field` is required/],
    [{ field: '' }, /`field` is required/],
  ])('rejects %o', (options, message) => {
    expect(() => schema().plugin(atomicCounter, options)).toThrow(message);
  });
  it('rejects a missing options object', () => {
    expect(() => schema().plugin(atomicCounter)).toThrow(/`field` is required/);
  });
});

it('uses the real clock by default', async () => {
  const s = new mongoose.Schema({ n: Number });
  s.plugin(atomicCounter, { field: 'n', id: 'clock', resetEvery: 'year' });
  await db.conn.model('Clock', s).create({});
  const year = String(new Date().getUTCFullYear());
  expect(await db.conn.collection('counters').distinct('_id', { _id: /^clock/ })).toEqual([`clock|${year}`]);
});

describe('duplicate-key retry', () => {
  const coll = () => db.conn.collection('counters');
  let original;
  afterEach(() => {
    if (original) coll().findOneAndUpdate = original;
  });
  const failWith = (codes) => {
    original = coll().findOneAndUpdate;
    const queue = [...codes];
    coll().findOneAndUpdate = function (...args) {
      const code = queue.shift();
      if (code) return Promise.reject(Object.assign(new Error(`E${code}`), { code }));
      return original.apply(this, args);
    };
  };
  const model = (name) => {
    const s = new mongoose.Schema({ n: Number });
    s.plugin(atomicCounter, { field: 'n', id: name });
    return db.conn.model(name, s);
  };

  it('retries once after E11000', async () => {
    const M = model('Retry');
    failWith([11000]);
    expect((await M.create({})).n).toBe(1);
  });
  it('gives up after a second E11000', async () => {
    const M = model('Retry2');
    failWith([11000, 11000]);
    await expect(M.create({})).rejects.toThrow('E11000');
    expect(await M.countDocuments()).toBe(0);
  });
  it('does not retry other errors', async () => {
    const M = model('Retry3');
    failWith([50, 0]);
    await expect(M.create({})).rejects.toThrow('E50');
    expect(await M.currentCounterValue('Retry3')).toBeNull();
  });
});

it('writes nested paths on raw insertMany objects', async () => {
  const s = new mongoose.Schema({ meta: { no: Number, code: String } });
  s.plugin(atomicCounter, { field: 'meta.no', id: 'nested', format: { field: 'meta.code', prefix: 'N', pad: 2 } });
  const M = db.conn.model('Nested', s);
  const docs = await M.insertMany([{}, { meta: {} }], { ordered: true });
  expect(docs.map((d) => [d.meta.no, d.meta.code])).toEqual([
    [1, 'N01'],
    [2, 'N02'],
  ]);
  expect((await M.create({})).meta.no).toBe(3);
});

it('keys scopes by Date and fails on a null parent path', async () => {
  const s = new mongoose.Schema({ n: Number, day: Date, a: { b: String } });
  s.plugin(atomicCounter, { field: 'n', id: 'dscope', scope: ['day'] });
  s.plugin(atomicCounter, { field: 'n', id: 'pscope', scope: ['a.b'], disableHooks: true });
  const M = db.conn.model('DScope', s);
  const day = new Date('2026-05-01T00:00:00Z');
  await M.create({ day });
  expect(await M.currentCounterValue('dscope', { day })).toBe(1);
  expect(await db.conn.collection('counters').distinct('_id', { _id: /^dscope/ })).toEqual([
    `dscope|day=${encodeURIComponent(day.toISOString())}`,
  ]);
  await expect(M.nextCounterValue('pscope', { a: null })).rejects.toThrow(/scope field "a.b"/);
});

it('resetCounter with a value and no scope values updates every existing key only', async () => {
  const s = new mongoose.Schema({ n: Number, team: String });
  s.plugin(atomicCounter, { field: 'n', id: 'all', scope: ['team'] });
  const M = db.conn.model('All', s);
  await M.create({ team: 'a' });
  await M.create({ team: 'b' });
  await M.create({ team: 'b' });
  await M.resetCounter('all', null, 10);
  expect(await M.currentCounterValue('all', { team: 'a' })).toBe(10);
  expect(await M.currentCounterValue('all', { team: 'b' })).toBe(10);
  expect(await M.currentCounterValue('all', { team: 'c' })).toBeNull();
});

it('scope values that look like separators cannot collide', async () => {
  const s = new mongoose.Schema({ n: Number, a: String, b: String });
  s.plugin(atomicCounter, { field: 'n', id: 'sep', scope: ['a', 'b'] });
  const M = db.conn.model('Sep', s);
  const x = await M.create({ a: 'x|b=y', b: 'z' });
  const y = await M.create({ a: 'x', b: 'y|b=z' });
  expect([x.n, y.n]).toEqual([1, 1]);
});
