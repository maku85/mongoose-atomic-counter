# mongoose-atomic-counter

[![CI](https://github.com/maku85/mongoose-atomic-counter/actions/workflows/ci.yml/badge.svg)](https://github.com/maku85/mongoose-atomic-counter/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/mongoose-atomic-counter)](https://www.npmjs.com/package/mongoose-atomic-counter)
[![license](https://img.shields.io/npm/l/mongoose-atomic-counter)](https://github.com/maku85/mongoose-atomic-counter/blob/main/LICENSE)

Auto-increment and sequence fields for Mongoose 8 and 9, with one atomic database operation per value.

- Sequential numbers (`1, 2, 3…`) with a custom `start` and `step`
- Separate sequences per scope, e.g. per company (`scope: ['company']`)
- Sequences that restart every year, month or day, in any time zone, based on the clock or on a document date (an invoice dated December 31 stays in that year's series)
- An optional formatted copy, e.g. `INV-2026-000042`, while the number field stays numeric. The year comes from the counter itself, so text and number always agree
- `insertMany` support: one database round trip per counter key, values assigned in input order
- Transactions: the increment uses the document's session, so an aborted transaction gives the number back
- Manual increment, reservation of value ranges, reset and inspection methods
- Written for Mongoose 9 middleware (async hooks, no `next()`). Also runs on Mongoose 8. No runtime dependencies.

It is a maintained alternative to [`mongoose-sequence`](https://www.npmjs.com/package/mongoose-sequence), which does not work with Mongoose 9. See [Migrating from mongoose-sequence](https://github.com/maku85/mongoose-atomic-counter/blob/main/docs/migrating-from-mongoose-sequence.md).

## Install

```sh
npm install mongoose-atomic-counter
# or: pnpm add mongoose-atomic-counter
```

Requires Node.js 22.12 or later and Mongoose `>=8 <10` (a peer dependency). Tested on Node.js 22, 24 and 26, and on MongoDB 6.0, 7.0, 8.0 and 8.2. Transactions need a replica set or a sharded cluster.

## Quick start

```js
const mongoose = require('mongoose');
const atomicCounter = require('mongoose-atomic-counter');

const invoiceSchema = new mongoose.Schema({
  company: { type: mongoose.Schema.Types.ObjectId, required: true },
  issuedAt: { type: Date, required: true },
  seq: { type: Number, required: true },    // 1, 2, 3… per company and per year of issuedAt
  number: { type: String, required: true }, // 'INV-2026-000001'
});

invoiceSchema.plugin(atomicCounter, {
  field: 'seq',
  id: 'invoice',
  scope: ['company'],
  resetEvery: 'year',
  dateField: 'issuedAt',
  timezone: 'Europe/Rome',
  format: { field: 'number', prefix: 'INV-{period}-', pad: 6 },
});

// Recommended: lets the database refuse duplicates (see "Preventing duplicates")
invoiceSchema.index({ company: 1, number: 1 }, { unique: true });

const Invoice = mongoose.model('Invoice', invoiceSchema);

const inv = await Invoice.create({ company: companyId, issuedAt: new Date('2026-03-14') });
inv.seq;    // 1
inv.number; // 'INV-2026-000001'
```

ESM works too: `import atomicCounter from 'mongoose-atomic-counter'`.

A complete, runnable version of this example, with transactions and a check of every number it creates, is in [`examples/invoices.js`](https://github.com/maku85/mongoose-atomic-counter/blob/main/examples/invoices.js).

### TypeScript

The package ships its own declarations. Add the plugin's methods to your model type: `Methods` for `setNext` and `Statics` for the other methods.

```ts
import mongoose, { type Model, type Types } from 'mongoose';
import atomicCounter, { type Methods, type Statics } from 'mongoose-atomic-counter';

interface Invoice {
  company: Types.ObjectId;
  seq?: number;
  number?: string;
}
type InvoiceModel = Model<Invoice, {}, Methods> & Statics;

const invoiceSchema = new mongoose.Schema<Invoice, InvoiceModel>({
  company: { type: mongoose.Schema.Types.ObjectId, required: true },
  seq: Number,
  number: String,
});
invoiceSchema.plugin(atomicCounter, { field: 'seq', id: 'invoice', scope: ['company'] });

const Invoice = mongoose.model<Invoice, InvoiceModel>('Invoice', invoiceSchema);

const seq: number = await Invoice.nextCounterValue('invoice', { company: companyId });
const doc = await new Invoice({ company: companyId }).setNext('invoice'); // typed as the document
```

The option types are exported too: `Options` and `FormatOptions`. With `import atomicCounter = require('mongoose-atomic-counter')` they are `atomicCounter.Options`, `atomicCounter.Methods` and so on.

## How it works

All counters live in one collection (default `counters`), one document per counter key:

```js
{ _id: 'invoice|company=65f0c0ffee0000000000abcd|2026', seq: 42 }
```

The key is made of the counter `id`, the value of each `scope` field, and the period when `resetEvery` is set. Each value comes from one atomic `findOneAndUpdate` with `$inc` and `upsert`. The plugin never reads and then writes, so parallel saves can't get the same number. If two inserts create the same key at the same moment, the one that loses retries once.

`seq` counts how many values have been issued, so the latest value is `start + (seq - 1) * step`. With the defaults (`start: 1`, `step: 1`), `seq` is the latest value.

### Stored format

This format is part of the public API: it changes only in a major version, with a migration note.

- `_id`: the counter `id`, then `|path=value` for each `scope` path in the order of the `scope` option, then `|period` when `resetEvery` is set. Values are URI-encoded (`encodeURIComponent`), ObjectIds are written as hex strings and dates as ISO strings. Periods are `2026`, `2026-03` or `2026-03-14`.
- `seq`: how many values the key has issued.

You can inspect and repair counters with `mongosh`. Prefer the plugin's methods (`currentCounterValue`, `resetCounter`) when you can, because they build the key for you:

```js
// Every key of the 'invoice' counter, highest first
db.counters.find({ _id: /^invoice(\||$)/ }).sort({ seq: -1 })

// With the default start and step, seq is the latest number: the next invoice of this key gets 121
db.counters.updateOne({ _id: 'invoice|company=65f0c0ffee0000000000abcd|2026' }, { $set: { seq: 120 } })
```

## Options

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `field` | `string` | **required** | Path that receives the number. Nested paths (`'meta.no'`) work. |
| `id` | `string` | `<modelName>_<field>` | Counter id, used in keys and in method calls. **Required when `scope` is set.** Must not contain `\|`. Two schemas that use the same `id` share the counter. Discriminators use the base model's name, so they share the base model's counter. Prefer an explicit id: default ids can collide (model `A_b` with field `c`, and model `A` with field `b_c`, both give `A_b_c`). |
| `start` | `integer` | `1` | First value. |
| `step` | `positive integer` | `1` | Added for each new value. |
| `scope` | `string[]` | `[]` | Paths whose values each get their own sequence, e.g. `['company']` or `['company', 'branch']`. Every scope path must have a single value (string, number, boolean, date or ObjectId) when a number is assigned, or the save fails with an error. Arrays and objects are refused, because they have no unambiguous text form. ObjectIds and populated refs are keyed by their id. |
| `resetEvery` | `'year' \| 'month' \| 'day'` | none | Start a new sequence each period. Nothing runs on a timer: the period is part of the key, so the first value of a new period is `start`. |
| `dateField` | `string` | none | Date path that decides the period, e.g. `'issuedAt'`. A date-only string such as `'2026-01-01'` means midnight UTC, which is still December 31 in time zones west of UTC. Without it, the period is when the number is assigned. Needs `resetEvery`. A document without a valid date fails to save. Use it when documents can be dated in a different period than the one they are saved in, such as an invoice dated December 31 and entered on January 2. |
| `timezone` | `string` (IANA) | `'UTC'` | Time zone that decides where a period begins and ends, e.g. `'Europe/Rome'`. Applies to `dateField` too. |
| `now` | `() => Date` | `() => new Date()` | Clock used to pick the period when there is no `dateField`. Mainly for tests. |
| `format` | `object` | none | Also writes a formatted string to a second path. See below. |
| `collection` | `string` | `'counters'` | Collection that stores the counters. |
| `disableHooks` | `boolean` | `false` | Do not assign values on `save`/`insertMany`. Assign them yourself with `setNext`, `nextCounterValue` or `reserveCounterValues`. |

### `format`

```js
format: { field: 'number', prefix: 'INV-', pad: 6 }                         // 'INV-000042'
format: { field: 'number', prefix: 'INV-{period}-', pad: 6 }                // 'INV-2026-000042'
format: { field: 'number', prefix: (doc) => `${doc.series}-`, pad: 4 }      // 'A-0042'
format: { field: 'number', fn: (value, doc, { period }) => `${period}/${value}` } // '2026-03/42'
```

- `field` (required): path that receives the string.
- `prefix`: a string, or a function `(doc, { period })`. Default `''`. In a string, `{period}` is replaced with the counter's period.
- `pad`: pads the number with leading zeros to this many digits. Default `0`.
- `fn(value, doc, { period })`: builds the whole string itself. When set, `prefix` and `pad` are ignored.

`period` is the period of the counter key: `'2026'`, `'2026-03'` or `'2026-03-14'` depending on `resetEvery`, or `null` without it (then `{period}` becomes `''`). Use it instead of reading the date yourself: it uses the same date (`dateField` or the clock) and the same `timezone` as the counter, so the year in the text always matches the series the number belongs to.

The number field keeps the number. The string is written only when the plugin assigns the number. In `insertMany`, `doc` is the raw object you passed in, not a document.

### Several counters on one schema

Apply the plugin once per counter:

```js
schema.plugin(atomicCounter, { field: 'orderNo' });
schema.plugin(atomicCounter, { field: 'ticketNo', id: 'ticket', start: 1000 });
```

## When a value is assigned

- **`save()` / `Model.create()`**: in an async `pre('validate')` hook, only when the document is new and `field` is empty (`null`, `undefined` or `''`). A value you set yourself is never overwritten, so don't give `field` a schema default: `default: 0` turns numbering off. Assigning before validation lets you declare `field` and `format.field` as `required: true`. A `pre('save')` hook covers `save({ validateBeforeSave: false })`. Calling `doc.validate()` on a new document assigns its number then, and the later `save()` keeps it.
- **`Model.insertMany()`**: in an async `pre('insertMany')` hook. Documents that already have a value are skipped. The rest are grouped by counter key, and each key gets one `$inc` for the whole group. Values are assigned in input order, so they are contiguous within the batch. Scope and date values are read after casting and schema defaults (`'01'` and `1` for a Number path share a counter). Defaults of those paths are written into the objects you pass. With `lean: true`, Mongoose skips casting, so the raw values are used.
- **Subdocuments**: numbers are assigned to top-level documents only. A subdocument whose schema uses the plugin must already have the value, or the save fails with an error. Apply the plugin to the parent schema instead.
- **Not assigned** on `updateOne`, `findOneAndUpdate`, `bulkWrite`, `replaceOne` or the native driver. Use `nextCounterValue` there, or `reserveCounterValues` for a batch.

The plugin defines its own `insertMany` static, which calls Mongoose's `insertMany`. It is needed because Mongoose 9 does not pass `insertMany` options (including `session`) to `pre('insertMany')` hooks.

## Methods

The method arguments are counter ids: the `id` option, or the default `<modelName>_<field>`. `scopeValues` is an object with a value for each scope path, e.g. `{ company: companyId }`. A document works too. When `resetEvery` is set, methods act on the current period. With `dateField`, put a date under the same path in `scopeValues` (e.g. `{ company, issuedAt: someDate }`) to target the period of that date. All methods return promises. Passing a callback throws a `TypeError`, so code ported from callback-style plugins fails loudly instead of waiting forever.

### `doc.setNext(id)` → `Promise<doc>`

Assigns the next value of counter `id` and saves the document. It assigns even if the field already has a value. Uses the document's session.

### `Model.nextCounterValue(id, scopeValues?, options?)` → `Promise<number>`

Uses up the next value and returns it. No document is involved. Meant for `disableHooks: true`, or for paths the hooks don't cover:

```js
schema.plugin(atomicCounter, { field: 'seq', id: 'ticket', disableHooks: true });
const seq = await Ticket.nextCounterValue('ticket');
await Ticket.updateOne({ _id }, { $set: { seq } });
```

Pass `{ session }` as `options` to take the value inside a transaction. If the transaction aborts, the value is given back:

```js
await connection.transaction(async (session) => {
  const seq = await Ticket.nextCounterValue('ticket', null, { session });
  await Ticket.updateOne({ _id }, { $set: { seq } }, { session });
});
```

### `Model.reserveCounterValues(id, scopeValues, count, options?)` → `Promise<number[]>`

Uses up `count` contiguous values in one atomic operation and returns them in order. Useful for imports and `bulkWrite`, which the hooks don't cover. `options.session` works as in `nextCounterValue`.

```js
const values = await Order.reserveCounterValues('order', { company }, rows.length);
await Order.bulkWrite(rows.map((row, i) => ({ insertOne: { document: { ...row, orderNo: values[i] } } })));
```

### `Model.currentCounterValue(id, scopeValues?)` → `Promise<number | null>`

Returns the latest value issued for the key, or `null` if none has been. Nothing is used up.

### `Model.resetCounter(id, scopeValues?, value?)` → `Promise<void>`

- `resetCounter('invoice', { company })`: resets one key (the current period if `resetEvery` is set). The next value is `start`.
- `resetCounter('invoice')`: resets **every** key of the counter, all scopes and all periods.
- `resetCounter('invoice', { company }, 500)`: makes `500` the latest value, so the next one is `500 + step`. `value` must be a number the counter could issue (`start + k * step`). Otherwise the call throws a `RangeError` (or a `TypeError` if it is not a number).
- `resetCounter('invoice', null, 500)`: on a scoped counter, sets every key that already exists. On an unscoped counter, sets the current key, creating it if needed.

## Gaps, transactions and concurrency

**Without a transaction, the sequence can have gaps.** The number is taken from the counter before the document is written. If the write then fails (validation error, duplicate key, crash) and the document is dropped, that number is gone and nothing reuses it. Counters never decrement. If you fix the document and save the **same** object again, it keeps its number, so there is no gap.

**With a transaction, a rolled-back save gives the number back.** The increment uses the document's session (`doc.$session()`, the `session` option of `create`/`insertMany`, or Mongoose's `transactionAsyncLocalStorage`), so it rolls back with the transaction:

```js
await connection.transaction(async (session) => {
  await Invoice.create([{ company }], { session });
});
```

If the transaction aborts and you save the same document (or insert the same array) again, the plugin assigns a fresh number, because another save may have taken the one given back. So two documents never get the same number. Saving again inside the same, still running transaction keeps the number. Only numbers the plugin assigned are checked this way: a value you set yourself is always kept.

If you need gap-free numbers, for example for invoices in some jurisdictions, save inside a transaction. Two transactions that take a number from the same counter key at the same time conflict on the counter document. MongoDB aborts one of them with a `TransientTransactionError`, and `connection.transaction()` retries it. Under heavy write load on one key, expect retries.

## Preventing duplicates

The counter alone guarantees that it never issues the same value twice. Two cases can still put duplicates in your collection:

- **A value set by hand.** The plugin never overwrites it, but it also does not move the counter. If you insert `seq: 50` while the counter is at 42, the counter issues 50 again eight saves later.
- **A missing or wrong seed.** If you migrate existing data without seeding the counters, numbering starts again at `start`.

Add a unique index, so the database refuses the second write instead of storing it. Include the scope fields, and something that tells the periods apart when `resetEvery` is set (the number repeats every period):

```js
// Without resetEvery
schema.index({ company: 1, seq: 1 }, { unique: true });
// With resetEvery and a format that contains the period
schema.index({ company: 1, number: 1 }, { unique: true });
```

The plugin does not create this index for you, because which fields identify a period depends on your schema.

If a save fails with a duplicate-key error on the numbered field, the counter is behind your data. Saving the same document again keeps its number and fails again: fix the counter with `resetCounter(id, scopeValues, highestExistingValue)`, then clear the field (`doc.seq = undefined`) or create a new document.

## Troubleshooting

| Message or symptom | Cause | Fix |
| --- | --- | --- |
| `counter "…" needs a value for scope field "…"` | A document has no value for a `scope` path when its number is assigned. | Set the field, or give it a schema default. Mark it `required` so the problem shows up in validation. |
| `… must be a single value (string, number, boolean, date or ObjectId)` | A `scope` path holds an array or an object. | Scope by a single field, e.g. `'address.country'` instead of `'address'`. |
| `counter "…" needs a value for date field "…"` / `got an invalid date` | `dateField` is empty or not a valid date. | Set the date, or give the path a default such as `Date.now`. |
| `unknown counter "…" (known: …)` | A method was called with an id the schema doesn't have, often after a migration or when relying on the default id. | Use one of the listed ids, or set `id` explicitly in the plugin options. |
| `… does not take a callback` | Code written for a callback API. | `await` the method instead. |
| `TransientTransactionError` / `WriteConflict` | Two transactions took a number from the same counter key at the same time. | Expected under load: `connection.transaction()` retries automatically. With your own sessions, retry the transaction. |
| Duplicate key error (`E11000`) on the numbered field | The counter is behind your data: numbers set by hand, or a migration without seeding. | Move the counter past the data with `resetCounter(id, scopeValues, highestValue)` or [`examples/seed-counters.js`](https://github.com/maku85/mongoose-atomic-counter/blob/main/examples/seed-counters.js), then save a new document (or clear the field first). |
| No number is assigned | The field has a schema default (`default: 0`); the document is not new; the write is an `updateOne`/`findOneAndUpdate`/`bulkWrite`; or `disableHooks` is on. | Remove the default. For other writes, use `nextCounterValue` or `reserveCounterValues`. |
| `"…" is empty on a subdocument` | The schema with the plugin is used as a subdocument. | Apply the plugin to the top-level schema. |
| Numbers skip values (gaps) | A save failed after its number was taken, outside a transaction. | Expected. For gap-free numbering, save inside a transaction (see above). |

## Comparison

| | mongoose-atomic-counter | `@typegoose/auto-increment` | `mongoose-sequence` |
| --- | --- | --- | --- |
| Mongoose 9 | yes | check its release notes | broken |
| Maintained | yes | yes | no (looking for a maintainer) |
| Per-document scope (per company…) | yes | no | yes (`reference_fields`) |
| Periodic reset (year/month/day) | yes, by clock or document date | no | no |
| Formatted string field | yes | no | no |
| `insertMany` | yes, one `$inc` per key | no | no (its README says the hooks are not called) |
| Transactions (uses the doc session) | yes | not documented | not documented |
| Manual increment | `setNext`, `nextCounterValue`, `reserveCounterValues` | no | `setNext` |
| Reset | `resetCounter`, to any value | no | `counterReset` (to 0) |
| TypeScript declarations | bundled | bundled | no |
| API style | promises | promises | callbacks |
| License | MIT | MIT | GPL-2.0 (per npm) |

The `@typegoose/auto-increment` column comes from its documented feature set (field auto-increment, a counter collection, start value and increment step). The `mongoose-sequence` column comes from its README.

## Contributing

Bug reports and pull requests are welcome: see [CONTRIBUTING.md](https://github.com/maku85/mongoose-atomic-counter/blob/main/CONTRIBUTING.md). Please report security problems, including any way to get the same number twice, privately as described in [SECURITY.md](https://github.com/maku85/mongoose-atomic-counter/blob/main/SECURITY.md).

## License

MIT
