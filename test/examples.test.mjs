// Runs the files in examples/, so the code users copy keeps working.
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import atomicCounter from 'mongoose-atomic-counter';
import { expect, inject, it } from 'vitest';
import { mongoose, useDb } from './helpers.mjs';

const db = useDb(import.meta.url);
const { seedCounters } = createRequire(import.meta.url)('../examples/seed-counters.js');

it('examples/invoices.js runs and its own assertions pass', async () => {
  const script = fileURLToPath(new URL('../examples/invoices.js', import.meta.url));
  const { stdout } = await promisify(execFile)(process.execPath, [script], {
    env: { ...process.env, MONGODB_URI: inject('mongoUri'), MONGODB_DB: 'mac_example_invoices' },
  });
  expect(stdout).toContain('INV-2027-000001');
});

it('examples/seed-counters.js continues each scope from its highest stored number', async () => {
  const s = new mongoose.Schema({ orderNo: Number, company: String, branch: { code: String } });
  s.plugin(atomicCounter, { field: 'orderNo', id: 'order', scope: ['company', 'branch.code'] });
  const Order = db.conn.model('SeedOrder', s);
  // Existing data written without the plugin, as another plugin left it.
  await Order.collection.insertMany([
    { orderNo: 5, company: 'acme', branch: { code: 'MI' } },
    { orderNo: 9, company: 'acme', branch: { code: 'MI' } },
    { orderNo: 3, company: 'acme', branch: { code: 'RM' } },
    { orderNo: 7, company: 'globex', branch: { code: 'MI' } },
    { company: 'acme', branch: { code: 'MI' } }, // no number: ignored
  ]);

  const done = await seedCounters(Order, { id: 'order', field: 'orderNo', scope: ['company', 'branch.code'] });
  expect(done).toHaveLength(3);

  const next = async (company, code) => (await Order.create({ company, branch: { code } })).orderNo;
  expect(await next('acme', 'MI')).toBe(10);
  expect(await next('acme', 'RM')).toBe(4);
  expect(await next('globex', 'MI')).toBe(8);
  expect(await next('globex', 'RM')).toBe(1); // no existing data: starts at `start`
});

it('seedCounters works for an unscoped counter', async () => {
  const s = new mongoose.Schema({ ticket: Number });
  s.plugin(atomicCounter, { field: 'ticket', id: 'ticket' });
  const Ticket = db.conn.model('SeedTicket', s);
  await Ticket.collection.insertMany([{ ticket: 41 }, { ticket: 12 }]);
  expect(await seedCounters(Ticket, { id: 'ticket', field: 'ticket' })).toEqual([{ scopeValues: null, value: 41 }]);
  expect((await Ticket.create({})).ticket).toBe(42);
});
