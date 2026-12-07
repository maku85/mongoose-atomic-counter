# Migrating from mongoose-sequence

This guide maps the options and methods in the [`mongoose-sequence` README](https://github.com/ramiel/mongoose-sequence#readme) to `mongoose-atomic-counter`. It then explains how to keep your existing numbers, and lists the behavior differences.

`mongoose-atomic-counter` is a separate implementation. It does not read the counters `mongoose-sequence` stored, so plan the seeding step below.

## Checklist

1. **Give every counter an explicit `id`, equal to its old id** (step 1 below). Otherwise your existing `setNext(...)` and reset calls point to a counter that doesn't exist.
2. **Rename the options** ([Options](#options)).
3. **Replace callbacks with `await`, and `counterReset` with `resetCounter`** ([Methods](#methods)).
4. **Seed the counters from your data before anything writes** ([Keep your existing numbers](#keep-your-existing-numbers)). Without this step, numbering restarts at `start` and creates duplicates.
5. **Add a unique index on the numbered field (with its scope fields), if you don't have one.** If a step above was missed, the database refuses duplicates instead of storing them. See [Preventing duplicates](https://github.com/maku85/mongoose-atomic-counter/blob/main/README.md#preventing-duplicates).
6. **Read the [behavior differences](#behavior-differences).**

## Step 1: keep the same counter ids

Without an `id` option, `mongoose-sequence` used the field name as the counter id. This plugin defaults to `<modelName>_<field>`. Set `id` explicitly to the id your code already uses:

```js
// Before: counter id 'orderNo' (the field name)
const AutoIncrement = require('mongoose-sequence')(mongoose);
orderSchema.plugin(AutoIncrement, { inc_field: 'orderNo' });

// After: same counter id, written out
const atomicCounter = require('mongoose-atomic-counter');
orderSchema.plugin(atomicCounter, { field: 'orderNo', id: 'orderNo' });

// If you already set an id, keep it as it is
invoiceSchema.plugin(AutoIncrement, { id: 'invoice_seq', inc_field: 'number' }); // before
invoiceSchema.plugin(atomicCounter, { id: 'invoice_seq', field: 'number' }); // after
```

Calls such as `doc.setNext('orderNo')` then keep working as they are. An unknown id is not ignored: the call throws `unknown counter "<id>"` and lists the ids that exist. Two schemas that use the same `id` share one counter, so make each id unique unless you want that.

There is no factory: `mongoose-sequence` needed `AutoIncrementFactory(connection)` for each connection. Here the counters are stored through the connection the model belongs to, so models from `connection.model(...)` need nothing extra.

## Options

| mongoose-sequence | mongoose-atomic-counter | Notes |
| --- | --- | --- |
| `inc_field` | `field` | Required here. There is no `_id` default: to number `_id`, declare `_id: Number` and set `field: '_id'`. |
| `id` | `id` | Same meaning. Required when `scope` is set. **Set it explicitly when migrating**: the default is `<modelName>_<field>`, while mongoose-sequence fell back to the field name (see [step 1](#step-1-keep-the-same-counter-ids)). |
| `reference_fields` | `scope` | Array of paths. One sequence per combination of values. Nested paths work. |
| `start_seq` | `start` | Default `1`. |
| `inc_amount` | `step` | Default `1`. Must be a positive integer. |
| `disable_hooks` | `disableHooks` | Default `false`. |
| `collection_name` | `collection` | Default `counters` (the same name, see [Seeding](#keep-your-existing-numbers)). |
| `parallel_hooks` | none | Not needed: hooks are plain async functions. |
| none | `resetEvery`, `timezone` | New: sequences per year, month or day. |
| none | `format` | New: formatted string such as `INV-000042`. |

## Methods

| mongoose-sequence | mongoose-atomic-counter | Notes |
| --- | --- | --- |
| `doc.setNext(id, callback)` | `await doc.setNext(id)` | Promise instead of callback. Assigns and saves, like before. |
| `Model.counterReset(id, callback)` | `await Model.resetCounter(id)` | Resets every key of the counter. |
| `Model.counterReset(id, reference, callback)` | `await Model.resetCounter(id, scopeValues)` | `scopeValues` is an object such as `{ country: 'France', city: 'Paris' }`. |
| none | `Model.resetCounter(id, scopeValues, value)` | Reset to a value (the next one is `value + step`). |
| none | `Model.nextCounterValue(id, scopeValues?)` | Get a number without a document. |
| none | `Model.currentCounterValue(id, scopeValues?)` | Read the latest value without using one up. |

Callbacks are gone everywhere: every method returns a promise. A call that still passes a function, such as `doc.setNext('orderNo', cb)` or `Model.resetCounter('orderNo', cb)`, is rejected with a `TypeError` ("does not take a callback"). It never waits for a callback that nobody calls, and it does nothing to the counter. Running your test suite after the migration therefore finds every call you missed.

## Keep your existing numbers

The `mongoose-sequence` README does not document how it stores its counters, so do not try to convert its counter documents. Seed the new counters from your data instead: for each counter key, the latest value is the maximum that is already stored. This also stays correct if the old counters had drifted.

1. Deploy the new schema config, but **don't write yet** (or run the script during a maintenance window). Otherwise new documents could get numbers that already exist.
2. To keep the two plugins' data apart, use a fresh collection, e.g. `collection: 'atomic_counters'`. Drop the old `counters` collection only after you have checked the result.
3. Copy [`examples/seed-counters.js`](https://github.com/maku85/mongoose-atomic-counter/blob/main/examples/seed-counters.js) into your project and run `seedCounters` once per counter, with the models that have the new plugin applied:

```js
const { seedCounters } = require('./seed-counters');

await seedCounters(Order, { id: 'order', field: 'orderNo', scope: ['company'] });
await seedCounters(Ticket, { id: 'ticket', field: 'ticketNo' }); // unscoped counter
```

For each scope, it finds the highest number already stored and makes it the counter's latest value, so the next document gets `max + step`. It goes through `resetCounter(id, scopeValues, value)`, which builds the counter key exactly as the plugin does, so the script never needs to know the key format. The script runs in this project's CI, so it stays in step with the plugin.

Each `max` must be a value the counter could issue (`start + k * step`). With the defaults, every integer qualifies. If not, `resetCounter` throws a `RangeError`, and you can round `max` up to the next valid value. The script does not handle counters with `resetEvery`, whose keys also hold a period; `mongoose-sequence` had no such option, so a migrated counter never has one at first.

4. Check the result with `await Model.currentCounterValue(id, scopeValues)`, then enable writes. With a unique index in place (checklist step 5), a counter that was seeded too low cannot create duplicates: the write fails instead.

## Behavior differences

- **Promises only.** No callbacks, in line with Mongoose 9. A callback argument throws a `TypeError`.
- **`insertMany` assigns numbers.** The `mongoose-sequence` README says its hooks are not called for `insertMany`. Here they are, and values are contiguous within the batch. If you worked around this before (for example with `create([...])`), you can keep the workaround or drop it.
- **Existing values are kept.** On save, a number is assigned only when the document is new and the field is empty. `setNext` still overwrites, as it did before.
- **Assigned before validation.** The number is set in `pre('validate')`, so the numbered field can be `required: true`.
- **Missing scope values fail loudly.** A save throws if a `scope` path has no value. It does not fall back to a shared counter.
- **Changing a scope value later does not renumber the document**, the same as before.
- **Transactions.** The increment runs in the document's session, so an aborted transaction gives the number back. Outside a transaction, a failed save still uses up its number (gaps).
- **Default counter id.** `<modelName>_<field>` instead of the field name. If two models use the same `id`, they share one counter.
- **No `_id` default.** `field` is always explicit.
- **Mongoose versions.** Mongoose 8 and 9 only.
