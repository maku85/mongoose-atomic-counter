import atomicCounter from 'mongoose-atomic-counter';
import { expect, it } from 'vitest';
import { mongoose, useDb } from './helpers.mjs';

const db = useDb(import.meta.url);
const range = (n) => Array.from({ length: n }, (_, i) => i + 1);

it('200 parallel saves get 200 distinct contiguous values', async () => {
  const s = new mongoose.Schema({ n: Number });
  s.plugin(atomicCounter, { field: 'n' });
  const M = db.conn.model('Par', s);
  const docs = await Promise.all(range(200).map(() => M.create({})));
  expect(docs.map((d) => d.n).sort((a, b) => a - b)).toEqual(range(200));
});

it('two scopes in parallel stay contiguous and independent', async () => {
  const s = new mongoose.Schema({ n: Number, company: String });
  s.plugin(atomicCounter, { field: 'n', id: 'inv', scope: ['company'] });
  const M = db.conn.model('ParScoped', s);
  const docs = await Promise.all(range(200).map((i) => M.create({ company: i % 2 ? 'a' : 'b' })));
  for (const company of ['a', 'b']) {
    const values = docs.filter((d) => d.company === company).map((d) => d.n);
    expect(values.sort((x, y) => x - y)).toEqual(range(100));
  }
});
