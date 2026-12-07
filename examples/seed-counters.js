// Seeds counters from the data you already have: for each counter key, the latest value is the
// highest number stored. Run it once when you add this plugin to a collection that already has
// numbers, e.g. after migrating from mongoose-sequence, before anything writes new documents.
//
// Copy `seedCounters` into your project and call it with your own models (see `main` below):
//   MONGODB_URI="mongodb://localhost:27017/app" node examples/seed-counters.js
const mongoose = require('mongoose');

/**
 * Sets each counter key of `id` to the highest `field` value stored for that key.
 * Uses the plugin's resetCounter(), so it builds keys exactly as the plugin does.
 * Counters with `resetEvery` are not handled: their key also holds a period.
 * @param {import('mongoose').Model<any> & import('mongoose-atomic-counter').Statics} Model
 *   a model with the plugin applied
 * @param {{ id: string, field: string, scope?: string[] }} counter
 * @returns {Promise<{ scopeValues: object | null, value: number }[]>} what was set
 */
async function seedCounters(Model, { id, field, scope = [] }) {
  const groupId = Object.fromEntries(scope.map((path, i) => [`s${i}`, `$${path}`]));
  const rows = await Model.aggregate([
    { $match: { [field]: { $type: 'number' } } },
    { $group: { _id: scope.length ? groupId : null, max: { $max: `$${field}` } } },
  ]);
  const done = [];
  for (const row of rows) {
    const scopeValues = scope.length
      ? nest(
          scope,
          scope.map((_, i) => row._id[`s${i}`]),
        )
      : null;
    // `max` must be a value the counter can issue (start + k * step), otherwise this throws a
    // RangeError. With the default start and step every integer qualifies.
    await Model.resetCounter(id, scopeValues, row.max); // the next value is max + step
    done.push({ scopeValues, value: row.max });
  }
  return done;
}

// ['a.b'], [value] -> { a: { b: value } }: the shape resetCounter expects for nested paths.
function nest(paths, values) {
  const out = {};
  paths.forEach((path, i) => {
    const parts = path.split('.');
    let cur = out;
    for (const part of parts.slice(0, -1)) {
      cur[part] ??= {};
      cur = cur[part];
    }
    cur[parts.at(-1)] = values[i];
  });
  return out;
}

async function main() {
  // Replace with your own models: they must have the plugin applied with the same id and scope.
  const atomicCounter = require('mongoose-atomic-counter');
  const orderSchema = new mongoose.Schema({ company: String, orderNo: Number });
  orderSchema.plugin(atomicCounter, { field: 'orderNo', id: 'order', scope: ['company'] });
  const Order = mongoose.model('Order', orderSchema);

  await mongoose.connect(process.env.MONGODB_URI);
  for (const { scopeValues, value } of await seedCounters(Order, {
    id: 'order',
    field: 'orderNo',
    scope: ['company'],
  })) {
    console.log('order', JSON.stringify(scopeValues), '->', value);
  }
  await mongoose.disconnect();
}

if (require.main === module) {
  main().catch(async (err) => {
    console.error(err);
    await mongoose.disconnect();
    process.exit(1);
  });
}

module.exports = { seedCounters };
