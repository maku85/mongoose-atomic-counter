import atomicCounter from 'mongoose-atomic-counter';
import { expect, it } from 'vitest';
import { mongoose, useDb } from './helpers.mjs';

const db = useDb(import.meta.url);

function invoiceModel(name, extra = {}) {
  const s = new mongoose.Schema({ seq: Number, number: String, company: String, issuedAt: Date });
  s.plugin(atomicCounter, {
    field: 'seq',
    id: name,
    scope: ['company'],
    resetEvery: 'year',
    dateField: 'issuedAt',
    timezone: 'Europe/Rome',
    now: () => new Date('2027-01-02T10:00:00Z'), // "today" is in 2027
    format: { field: 'number', prefix: 'INV-{period}-', pad: 4 },
    ...extra,
  });
  return db.conn.model(name, s);
}

it('takes the period from the document date, not from the clock', async () => {
  const Invoice = invoiceModel('InvDate');
  const a = await Invoice.create({ company: 'acme', issuedAt: new Date('2026-12-30T09:00:00Z') });
  const b = await Invoice.create({ company: 'acme', issuedAt: new Date('2027-01-02T09:00:00Z') });
  // Backdated: written in 2027, dated 2026, continues the 2026 series.
  const c = await Invoice.create({ company: 'acme', issuedAt: '2026-12-31T23:30:00Z' }); // 00:30 on Jan 1 in Rome (UTC+1)
  const d = await Invoice.create({ company: 'acme', issuedAt: '2026-12-31T12:00:00Z' });
  expect([a, b, c, d].map((x) => x.number)).toEqual([
    'INV-2026-0001',
    'INV-2027-0001',
    'INV-2027-0002',
    'INV-2026-0002',
  ]);
});

it('groups insertMany by the period of each document', async () => {
  const Invoice = invoiceModel('InvDateMany');
  const docs = await Invoice.insertMany([
    { company: 'acme', issuedAt: new Date('2026-06-01') },
    { company: 'acme', issuedAt: new Date('2027-06-01') },
    { company: 'acme', issuedAt: new Date('2026-07-01') },
  ]);
  expect(docs.map((x) => x.number)).toEqual(['INV-2026-0001', 'INV-2027-0001', 'INV-2026-0002']);
});

it('refuses documents without a valid date instead of using the clock', async () => {
  const Invoice = invoiceModel('InvDateMissing');
  await expect(Invoice.create({ company: 'acme' })).rejects.toThrow(/needs a value for date field "issuedAt"/);
  await expect(Invoice.insertMany([{ company: 'acme', issuedAt: 'not a date' }])).rejects.toThrow();
  expect(await Invoice.countDocuments()).toBe(0);
});

it('methods read the date from scopeValues, or use the clock without one', async () => {
  const Invoice = invoiceModel('InvDateMethods');
  await Invoice.create({ company: 'acme', issuedAt: new Date('2026-05-05') });
  const in2026 = { company: 'acme', issuedAt: new Date('2026-01-01T12:00:00Z') };
  expect(await Invoice.currentCounterValue('InvDateMethods', in2026)).toBe(1);
  expect(await Invoice.currentCounterValue('InvDateMethods', { company: 'acme' })).toBeNull(); // 2027
  expect(await Invoice.nextCounterValue('InvDateMethods', in2026)).toBe(2);
  await Invoice.resetCounter('InvDateMethods', in2026);
  expect(await Invoice.currentCounterValue('InvDateMethods', in2026)).toBeNull();
});

it('validates dateField', () => {
  const s = new mongoose.Schema({ n: Number, d: Date });
  expect(() => s.plugin(atomicCounter, { field: 'n', dateField: 'd' })).toThrow(/needs `resetEvery`/);
});
