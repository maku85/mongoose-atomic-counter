// Invoice numbering: one series per company and per year of the invoice date, formatted as
// INV-2026-000001, created inside transactions so a failed invoice does not use up a number.
//
// Needs a replica set (transactions). It uses its own database, which it empties first:
//   MONGODB_URI="mongodb://localhost:27017/?replicaSet=rs0" node examples/invoices.js
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const atomicCounter = require('mongoose-atomic-counter');

const invoiceSchema = new mongoose.Schema({
  company: { type: mongoose.Schema.Types.ObjectId, required: true },
  issuedAt: { type: Date, required: true },
  seq: { type: Number, required: true }, // 1, 2, 3… per company and per year of issuedAt
  number: { type: String, required: true }, // 'INV-2026-000001'
  total: { type: Number, required: true },
});

invoiceSchema.plugin(atomicCounter, {
  field: 'seq',
  id: 'invoice',
  scope: ['company'],
  resetEvery: 'year',
  dateField: 'issuedAt', // an invoice dated December 31 stays in that year's series
  timezone: 'Europe/Rome',
  format: { field: 'number', prefix: 'INV-{period}-', pad: 6 },
});

// The database refuses duplicates even if something goes wrong (a bad seed, a value set by hand).
invoiceSchema.index({ company: 1, number: 1 }, { unique: true });

const Invoice = mongoose.model('Invoice', invoiceSchema);

// Everything that belongs to the invoice goes in the same transaction: if any write fails,
// the invoice and its number are rolled back together.
async function createInvoice(data) {
  let invoice;
  await mongoose.connection.transaction(async (session) => {
    [invoice] = await Invoice.create([data], { session });
    // ...other writes with { session }: stock movements, ledger entries, etc.
  });
  return invoice;
}

async function main() {
  await mongoose.connect(process.env.MONGODB_URI, { dbName: process.env.MONGODB_DB || 'atomic_counter_example' });
  await mongoose.connection.dropDatabase(); // the example's own database only
  await Invoice.init(); // builds the unique index
  await mongoose.connection.createCollection('counters'); // collections can't be created inside a transaction on old servers

  const acme = new mongoose.Types.ObjectId();
  const globex = new mongoose.Types.ObjectId();

  const a1 = await createInvoice({ company: acme, issuedAt: new Date('2026-03-14'), total: 100 });
  const a2 = await createInvoice({ company: acme, issuedAt: new Date('2026-03-15'), total: 250 });
  const g1 = await createInvoice({ company: globex, issuedAt: new Date('2026-03-15'), total: 80 });
  assert.deepEqual([a1.number, a2.number, g1.number], ['INV-2026-000001', 'INV-2026-000002', 'INV-2026-000001']);

  // Entered on January 2, dated December 31: continues the 2026 series. 23:30 UTC is already
  // January 1 in Rome, so that one starts the 2027 series.
  const late = await createInvoice({ company: acme, issuedAt: new Date('2026-12-31T10:00:00Z'), total: 40 });
  const newYear = await createInvoice({ company: acme, issuedAt: new Date('2026-12-31T23:30:00Z'), total: 60 });
  assert.equal(late.number, 'INV-2026-000003');
  assert.equal(newYear.number, 'INV-2027-000001');

  // A transaction that fails gives its number back: the next invoice gets 000004, not 000005.
  await assert.rejects(
    mongoose.connection.transaction(async (session) => {
      await Invoice.create([{ company: acme, issuedAt: new Date('2026-06-01'), total: 10 }], { session });
      throw new Error('payment failed');
    }),
    /payment failed/,
  );
  const next = await createInvoice({ company: acme, issuedAt: new Date('2026-06-01'), total: 10 });
  assert.equal(next.number, 'INV-2026-000004');

  const in2026 = { company: acme, issuedAt: new Date('2026-06-01') };
  assert.equal(await Invoice.currentCounterValue('invoice', in2026), 4);

  for (const inv of await Invoice.find().sort({ company: 1, number: 1 })) {
    console.log(String(inv.company).slice(-4), inv.issuedAt.toISOString().slice(0, 10), inv.number);
  }
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect();
  process.exit(1);
});
