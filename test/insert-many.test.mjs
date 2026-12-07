import atomicCounter from 'mongoose-atomic-counter';
import { expect, it } from 'vitest';
import { mongoose, useDb } from './helpers.mjs';

const db = useDb(import.meta.url);

it('assigns contiguous values in input order with one increment', async () => {
  const s = new mongoose.Schema({ n: Number, name: String });
  s.plugin(atomicCounter, { field: 'n', id: 'im' });
  const M = db.conn.model('Im', s);
  await M.create({ name: 'first' });
  const docs = await M.insertMany(['a', 'b', 'c', 'd'].map((name) => ({ name })));
  expect(docs.map((d) => [d.name, d.n])).toEqual([
    ['a', 2],
    ['b', 3],
    ['c', 4],
    ['d', 5],
  ]);
  expect(await M.currentCounterValue('im')).toBe(5);
});

it('skips documents with a preset value and groups by scope', async () => {
  const s = new mongoose.Schema({ n: Number, name: String, team: String });
  s.plugin(atomicCounter, { field: 'n', id: 'im2', scope: ['team'] });
  const M = db.conn.model('Im2', s);
  const docs = await M.insertMany([
    { name: 'a', team: 'x' },
    { name: 'b', team: 'x', n: 99 },
    { name: 'c', team: 'y' },
    { name: 'd', team: 'x' },
    new M({ name: 'e', team: 'y' }),
  ]);
  expect(docs.map((d) => [d.name, d.n])).toEqual([
    ['a', 1],
    ['b', 99],
    ['c', 1],
    ['d', 2],
    ['e', 2],
  ]);
});

it('accepts a single document', async () => {
  const s = new mongoose.Schema({ n: Number });
  s.plugin(atomicCounter, { field: 'n', id: 'im3' });
  const M = db.conn.model('Im3', s);
  const docs = await M.insertMany({});
  expect(docs[0].n).toBe(1);
});

it('works on discriminators (inherited insertMany static)', async () => {
  const s = new mongoose.Schema({ n: Number }, { discriminatorKey: 'kind' });
  s.plugin(atomicCounter, { field: 'n', id: 'disc' });
  const Base = db.conn.model('Disc', s);
  const Child = Base.discriminator('DiscChild', new mongoose.Schema({ extra: String }));
  await Base.insertMany([{}]);
  const docs = await Child.insertMany([{ extra: 'a' }, { extra: 'b' }]);
  expect(docs.map((d) => d.n)).toEqual([2, 3]);
  expect((await Child.create({})).n).toBe(4);
});
