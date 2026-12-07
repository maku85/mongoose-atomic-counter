// The TypeScript example from README.md, kept here so `pnpm typecheck` catches it going stale.
import mongoose, { type Model, type Types } from 'mongoose';
import atomicCounter, { type FormatOptions, type Methods, type Options, type Statics } from 'mongoose-atomic-counter';

interface Invoice {
  company: Types.ObjectId;
  seq?: number;
  number?: string;
}
// biome-ignore lint/complexity/noBannedTypes: same type as in the README, as Mongoose's docs write it
type InvoiceModel = Model<Invoice, {}, Methods> & Statics;

const invoiceSchema = new mongoose.Schema<Invoice, InvoiceModel>({
  company: { type: mongoose.Schema.Types.ObjectId, required: true },
  seq: Number,
  number: String,
});
invoiceSchema.plugin(atomicCounter, { field: 'seq', id: 'invoice', scope: ['company'] });

const Invoice = mongoose.model<Invoice, InvoiceModel>('Invoice', invoiceSchema);

export async function readmeExample(companyId: Types.ObjectId) {
  const seq: number = await Invoice.nextCounterValue('invoice', { company: companyId });
  const doc = await new Invoice({ company: companyId }).setNext('invoice'); // typed as the document
  const n: number | undefined = doc.seq;
  const options: Options = { field: 'seq', format: { field: 'number', pad: 4 } satisfies FormatOptions };
  return [seq, n, options];
}
