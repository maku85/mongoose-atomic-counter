import mongoose, { type Model } from 'mongoose';

import atomicCounter = require('mongoose-atomic-counter');

interface Invoice {
  seq?: number;
  number?: string;
  company: mongoose.Types.ObjectId;
}
type InvoiceModel = Model<Invoice, object, atomicCounter.Methods> & atomicCounter.Statics;

const schema = new mongoose.Schema<Invoice, InvoiceModel>({
  seq: Number,
  number: String,
  company: mongoose.Schema.Types.ObjectId,
});
schema.plugin(atomicCounter, {
  field: 'seq',
  id: 'invoice',
  scope: ['company'],
  resetEvery: 'year',
  format: { field: 'number', prefix: 'INV-', pad: 6 },
});
schema.plugin(atomicCounter.atomicCounter, { field: 'seq', id: 'x' });
schema.plugin(atomicCounter, {
  field: 'seq',
  id: 'dated',
  resetEvery: 'month',
  dateField: 'issuedAt',
  timezone: 'Europe/Rome',
  format: { field: 'number', prefix: (_doc, { period }) => `${period ?? ''}-` },
});
schema.plugin(atomicCounter, {
  field: 'seq',
  id: 'fn',
  format: { field: 'number', fn: (value, _doc, info) => `${info.period}/${value}` },
});
const Invoice = mongoose.model<Invoice, InvoiceModel>('Invoice', schema);

export async function check() {
  const n: number = await Invoice.nextCounterValue('invoice', { company: new mongoose.Types.ObjectId() });
  const c: number | null = await Invoice.currentCounterValue('invoice');
  await Invoice.resetCounter('invoice', null, 10);
  const doc = new Invoice({ company: new mongoose.Types.ObjectId() });
  const saved = await doc.setNext('invoice');
  const session = await mongoose.startSession();
  const next: number = await Invoice.nextCounterValue('invoice', null, { session });
  const range: number[] = await Invoice.reserveCounterValues('invoice', { company: 1 }, 5, { session });
  // @ts-expect-error count is required
  await Invoice.reserveCounterValues('invoice', null);
  const s: number | undefined = saved.seq;
  // @ts-expect-error resetEvery is limited
  schema.plugin(atomicCounter, { field: 'seq', resetEvery: 'week' });
  return [n, c, s, next, range];
}
