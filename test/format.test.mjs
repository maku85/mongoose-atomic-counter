import atomicCounter from 'mongoose-atomic-counter';
import { expect, it } from 'vitest';
import { mongoose, useDb } from './helpers.mjs';

const db = useDb(import.meta.url);

it('writes a padded, prefixed string and keeps the number numeric', async () => {
  const s = new mongoose.Schema({ seq: Number, number: String });
  s.plugin(atomicCounter, { field: 'seq', id: 'inv', format: { field: 'number', prefix: 'INV-2026-', pad: 6 } });
  const M = db.conn.model('Fmt', s);
  await M.create({});
  const doc = await M.create({});
  expect(doc.number).toBe('INV-2026-000002');
  const raw = await db.conn.collection('fmts').findOne({ _id: doc._id });
  expect(raw.seq).toBe(2);
  expect(typeof raw.seq).toBe('number');
});

it('accepts a format function and a prefix function', async () => {
  const s = new mongoose.Schema({ seq: Number, code: String, label: String, kind: String });
  s.plugin(atomicCounter, { field: 'seq', id: 'fn', format: { field: 'code', fn: (v, doc) => `${doc.kind}/${v}` } });
  const s2 = new mongoose.Schema({ seq: Number, label: String, kind: String });
  s2.plugin(atomicCounter, {
    field: 'seq',
    id: 'px',
    format: { field: 'label', prefix: (doc) => `${doc.kind}-`, pad: 3 },
  });
  const M = db.conn.model('FmtFn', s);
  const M2 = db.conn.model('FmtPx', s2);
  expect((await M.create({ kind: 'A' })).code).toBe('A/1');
  expect((await M2.create({ kind: 'B' })).label).toBe('B-001');
  const [d] = await M2.insertMany([{ kind: 'C' }]);
  expect(d.label).toBe('C-002');
});

it('passes the counter period to prefix strings, prefix functions and fn', async () => {
  const now = () => new Date('2026-03-14T12:00:00Z');
  const s = new mongoose.Schema({ a: Number, b: Number, c: Number, ta: String, tb: String, tc: String });
  s.plugin(atomicCounter, {
    field: 'a',
    id: 'pa',
    resetEvery: 'year',
    now,
    format: { field: 'ta', prefix: 'A{period}/' },
  });
  s.plugin(atomicCounter, {
    field: 'b',
    id: 'pb',
    resetEvery: 'month',
    now,
    format: { field: 'tb', prefix: (_doc, { period }) => `${period}-`, pad: 2 },
  });
  s.plugin(atomicCounter, {
    field: 'c',
    id: 'pc',
    resetEvery: 'day',
    now,
    format: { field: 'tc', fn: (v, _doc, { period }) => `${period}#${v}` },
  });
  const M = db.conn.model('FmtPeriod', s);
  const doc = await M.create({});
  expect([doc.ta, doc.tb, doc.tc]).toEqual(['A2026/1', '2026-03-01', '2026-03-14#1']);
  const [many] = await M.insertMany([{}]);
  expect([many.ta, many.tb, many.tc]).toEqual(['A2026/2', '2026-03-02', '2026-03-14#2']);
});

it('replaces {period} with an empty string without resetEvery', async () => {
  const s = new mongoose.Schema({ n: Number, t: String });
  s.plugin(atomicCounter, { field: 'n', id: 'np', format: { field: 't', prefix: 'X{period}-' } });
  expect((await db.conn.model('FmtNoPeriod', s).create({})).t).toBe('X-1');
});
