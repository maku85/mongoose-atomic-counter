import atomicCounter from 'mongoose-atomic-counter';
import { describe, expect, it } from 'vitest';
import { mongoose, useDb } from './helpers.mjs';

const db = useDb(import.meta.url);

async function abortedTransaction(fn) {
  await expect(
    db.conn.transaction(async (session) => {
      await fn(session);
      throw new Error('abort');
    }),
  ).rejects.toThrow('abort');
}

describe('numbers left on documents by an aborted transaction', () => {
  it('a document saved again after the abort does not reuse a number given back', async () => {
    const s = new mongoose.Schema({ n: Number });
    s.plugin(atomicCounter, { field: 'n', id: 'abort1' });
    const M = db.conn.model('Abort1', s);
    await M.createCollection();
    await M.create({}); // 1
    const doc = new M({});
    await abortedTransaction((session) => doc.save({ session }));
    expect(doc.n).toBe(2); // assigned, then rolled back in the counter only
    await doc.save();
    const other = await M.create({});
    expect([doc.n, other.n]).toEqual([2, 3]);
    expect((await M.find().sort({ n: 1 })).map((d) => d.n)).toEqual([1, 2, 3]);
  });

  it('a number given back by an abort and taken by someone else is not reused', async () => {
    const s = new mongoose.Schema({ n: Number });
    s.plugin(atomicCounter, { field: 'n', id: 'abortRace' });
    const M = db.conn.model('AbortRace', s);
    await M.createCollection();
    const doc = new M({});
    await abortedTransaction((session) => doc.save({ session }));
    const other = await M.create({}); // takes 1: the abort gave it back
    await doc.save();
    expect([other.n, doc.n]).toEqual([1, 2]);
  });

  it('a raw array inserted again after the abort gets fresh numbers', async () => {
    const s = new mongoose.Schema({ n: Number });
    s.plugin(atomicCounter, { field: 'n', id: 'abort2' });
    const M = db.conn.model('Abort2', s);
    await M.createCollection();
    const rows = [{}, {}];
    await abortedTransaction((session) => M.insertMany(rows, { session }));
    expect(rows.map((r) => r.n)).toEqual([1, 2]);
    await M.insertMany(rows);
    await M.create({});
    expect((await M.find().sort({ n: 1 })).map((d) => d.n)).toEqual([1, 2, 3]);
  });

  it('keeps the number when the counter still covers it (failed validation, then fixed)', async () => {
    const s = new mongoose.Schema({ n: Number, name: { type: String, required: true } });
    s.plugin(atomicCounter, { field: 'n', id: 'keepit' });
    const M = db.conn.model('KeepIt', s);
    const doc = new M({});
    await expect(doc.save()).rejects.toThrow(/name/);
    expect(doc.n).toBe(1);
    doc.name = 'ok';
    await doc.save();
    expect(doc.n).toBe(1); // no gap
    expect(await M.currentCounterValue('keepit')).toBe(1);
  });

  it('never replaces a value the user set, even if the counter is behind it', async () => {
    const s = new mongoose.Schema({ n: Number });
    s.plugin(atomicCounter, { field: 'n', id: 'mine' });
    const M = db.conn.model('Mine', s);
    const doc = await M.create({ n: 500 });
    expect(doc.n).toBe(500);
    expect(await M.currentCounterValue('mine')).toBeNull();
  });
});

describe('insertMany reads cast values and schema defaults', () => {
  it('applies defaults of the date field and scope fields', async () => {
    const s = new mongoose.Schema({
      n: Number,
      at: { type: Date, default: () => new Date('2026-04-01T10:00:00Z') },
      team: { type: String, default: 'core' },
    });
    s.plugin(atomicCounter, { field: 'n', id: 'defs', scope: ['team'], resetEvery: 'year', dateField: 'at' });
    const M = db.conn.model('Defs', s);
    const [a] = await M.insertMany([{}]);
    const b = await M.create({});
    expect([a.n, b.n, a.team, a.at.toISOString()]).toEqual([1, 2, 'core', '2026-04-01T10:00:00.000Z']);
  });

  it('keys cast values, so 1 and "01" share a counter', async () => {
    const s = new mongoose.Schema({ n: Number, team: Number, day: Date });
    s.plugin(atomicCounter, { field: 'n', id: 'cast', scope: ['team', 'day'] });
    const M = db.conn.model('Cast', s);
    const [a] = await M.insertMany([{ team: '01', day: '2026-01-01' }]);
    const b = await M.create({ team: 1, day: new Date('2026-01-01') });
    const [c] = await M.insertMany([{ team: ' 1', day: '2026-01-01T00:00:00Z' }]);
    expect([a.n, b.n, c.n]).toEqual([1, 2, 3]);
  });

  it('with lean, keys the raw values as stored', async () => {
    const s = new mongoose.Schema({ n: Number, team: String });
    s.plugin(atomicCounter, { field: 'n', id: 'lean', scope: ['team'] });
    const M = db.conn.model('Lean', s);
    await M.insertMany([{ team: 'a' }, { team: 'a' }], { lean: true });
    expect((await M.find().lean()).map((d) => d.n)).toEqual([1, 2]);
  });
});

it('rejects array and object scope values instead of sharing a counter', async () => {
  const s = new mongoose.Schema({ n: Number, tags: [String], addr: { c: String } });
  s.plugin(atomicCounter, { field: 'n', id: 'arr', scope: ['tags'] });
  s.plugin(atomicCounter, { field: 'n', id: 'obj', scope: ['addr'], disableHooks: true });
  const M = db.conn.model('ArrScope', s);
  await expect(M.create({ tags: ['a', 'b'] })).rejects.toThrow(/scope field "tags" .* must be a single value/);
  await expect(M.nextCounterValue('obj', { addr: { c: 'IT' } })).rejects.toThrow(/must be a single value/);
});

it('a cloned schema keeps the methods of the counters it inherited', async () => {
  const s = new mongoose.Schema({ a: Number, b: Number });
  s.plugin(atomicCounter, { field: 'a', id: 'c1' });
  const clone = s.clone();
  clone.plugin(atomicCounter, { field: 'b', id: 'c2' });
  expect(() => clone.plugin(atomicCounter, { field: 'a', id: 'c1' })).toThrow(/already/);
  const M = db.conn.model('Cloned', clone);
  const doc = await M.create({});
  expect([doc.a, doc.b]).toEqual([1, 1]);
  expect(await M.currentCounterValue('c1')).toBe(1);
  expect(await M.currentCounterValue('c2')).toBe(1);
  // The original schema did not gain the clone's counter.
  const O = db.conn.model('Original', s);
  await expect(O.currentCounterValue('c2')).rejects.toThrow(/unknown counter "c2" \(known: c1\)/);
});

it('fails loudly on subdocuments without a number, and accepts them with one', async () => {
  const item = new mongoose.Schema({ n: Number });
  item.plugin(atomicCounter, { field: 'n', id: 'sub' });
  const Parent = db.conn.model('Parent', new mongoose.Schema({ items: [item] }));
  await expect(Parent.create({ items: [{}] })).rejects.toThrow(/top-level documents only/);
  expect((await Parent.create({ items: [{ n: 7 }] })).items[0].n).toBe(7);
});

it('resetCounter requires a numeric value', async () => {
  const s = new mongoose.Schema({ n: Number });
  s.plugin(atomicCounter, { field: 'n', id: 'num' });
  const M = db.conn.model('Num', s);
  await expect(M.resetCounter('num', null, '500')).rejects.toThrow(/`value` must be a number/);
});

it('reports invalid dates from scope values, and numbers null insertMany entries', async () => {
  const s = new mongoose.Schema({ n: Number, at: Date });
  s.plugin(atomicCounter, { field: 'n', id: 'baddate', resetEvery: 'year', dateField: 'at' });
  const M = db.conn.model('BadDate', s);
  await expect(M.nextCounterValue('baddate', { at: 'nope' })).rejects.toThrow(/invalid date in "at"/);
  // Mongoose turns a null entry into an empty document; it is numbered by the validate hook.
  const s2 = new mongoose.Schema({ n: Number });
  s2.plugin(atomicCounter, { field: 'n', id: 'nullentry' });
  const N = db.conn.model('NullEntry', s2);
  expect((await N.insertMany([null, {}])).map((d) => d.n)).toEqual([2, 1]);
});
