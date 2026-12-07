const { AsyncLocalStorage } = require('node:async_hooks');
const { buildKey, getPath, PERIODS } = require('./key');

/**
 * @typedef {import('./key').Counter} Counter
 * @typedef {import('./key').ResolvedCounter} ResolvedCounter
 * @typedef {import('mongoose').Model<any>} AnyModel
 * @typedef {import('mongoose').ClientSession | undefined} Session
 * @typedef {Map<string, Counter>} CounterMap
 */

/** @type {WeakMap<import('mongoose').Schema, CounterMap>} */
const counters = new WeakMap();

/** @param {unknown} value */
function isEmpty(value) {
  return value == null || value === '';
}

/**
 * Callers migrating from callback-style plugins would otherwise wait forever for a callback
 * that is never called.
 * @param {string} method
 * @param {unknown[]} args
 */
function rejectCallback(method, args) {
  if (args.some((a) => typeof a === 'function')) {
    throw new TypeError(
      `mongoose-atomic-counter: ${method}() does not take a callback; it returns a promise (use await)`,
    );
  }
}

/** @param {string} s */
function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * @param {import('../index').Options | undefined} options
 * @returns {Counter}
 */
function normalize(options) {
  const o = options || /** @type {import('../index').Options} */ ({});
  if (typeof o.field !== 'string' || !o.field) {
    throw new TypeError('mongoose-atomic-counter: `field` is required');
  }
  const scope = o.scope || [];
  if (!Array.isArray(scope)) throw new TypeError('mongoose-atomic-counter: `scope` must be an array');
  if (scope.length && !o.id) {
    throw new TypeError('mongoose-atomic-counter: `id` is required when `scope` is set');
  }
  if (o.id != null && (typeof o.id !== 'string' || !o.id || o.id.includes('|'))) {
    throw new TypeError('mongoose-atomic-counter: `id` must be a non-empty string without "|"');
  }
  const start = o.start ?? 1;
  const step = o.step ?? 1;
  if (!Number.isSafeInteger(start)) throw new TypeError('mongoose-atomic-counter: `start` must be an integer');
  if (!Number.isSafeInteger(step) || step < 1) {
    throw new TypeError('mongoose-atomic-counter: `step` must be a positive integer');
  }
  if (o.resetEvery != null && !Object.hasOwn(PERIODS, o.resetEvery)) {
    throw new TypeError("mongoose-atomic-counter: `resetEvery` must be 'year', 'month' or 'day'");
  }
  if (o.dateField != null && (typeof o.dateField !== 'string' || !o.dateField || !o.resetEvery)) {
    throw new TypeError('mongoose-atomic-counter: `dateField` must be a path and needs `resetEvery`');
  }
  const timezone = o.timezone || 'UTC';
  new Intl.DateTimeFormat('en-US', { timeZone: timezone }); // throws RangeError on an unknown zone
  if (o.format != null && (typeof o.format.field !== 'string' || !o.format.field)) {
    throw new TypeError('mongoose-atomic-counter: `format.field` is required');
  }
  return {
    field: o.field,
    id: o.id, // defaulted to `<modelName>_<field>` once the model exists
    start,
    step,
    scope,
    resetEvery: o.resetEvery || null,
    timezone,
    dateField: o.dateField || null,
    now: o.now || (() => new Date()),
    format: o.format || null,
    collection: o.collection || 'counters',
    disableHooks: Boolean(o.disableHooks),
    issued: new WeakMap(),
  };
}

/**
 * @param {import('../index').FormatOptions} format
 * @param {number} value
 * @param {any} doc
 * @param {string | null} period The period of the counter key, so text and counter always agree.
 */
function formatValue(format, value, doc, period) {
  const { fn, prefix = '', pad = 0 } = format;
  const info = { period };
  if (fn) return fn(value, doc, info);
  const text = typeof prefix === 'function' ? prefix(doc, info) : prefix.replaceAll('{period}', period ?? '');
  return `${text}${String(value).padStart(pad, '0')}`;
}

/**
 * @param {Counter} counter
 * @param {number} last value of `seq` after the increment
 * @param {number} count
 */
function valuesUpTo(counter, last, count) {
  return Array.from({ length: count }, (_, i) => valueAt(counter, last - count + 1 + i));
}

// `seq` stores how many values were issued; this maps the n-th issued value to its number.
const valueAt = (/** @type {Counter} */ counter, /** @type {number} */ n) => counter.start + (n - 1) * counter.step;

/**
 * @param {AnyModel} Model
 * @param {Counter} counter
 * @param {string} key
 * @param {number} n
 * @param {Session} [session]
 * @returns {Promise<number>}
 */
async function increment(Model, counter, key, n, session) {
  const coll = countersCollection(Model, counter);
  const run = () =>
    coll.findOneAndUpdate({ _id: key }, { $inc: { seq: n } }, { upsert: true, returnDocument: 'after', session });
  let doc;
  try {
    doc = await run();
  } catch (err) {
    // Two concurrent upserts on a missing key: one loses with E11000, the doc now exists.
    if (/** @type {{ code?: number }} */ (err)?.code !== 11000) throw err;
    doc = await run();
  }
  // Driver 6+ (Mongoose 8+) returns the document itself; with upsert it always exists.
  return /** @type {{ seq: number }} */ (doc).seq; // values seq-n+1 .. seq are ours
}

/**
 * @param {AnyModel} Model
 * @param {Counter} counter
 * @returns {import('mongoose').mongo.Collection<{ _id: string; seq: number }>}
 */
function countersCollection(Model, counter) {
  return /** @type {any} */ (Model.db.collection(counter.collection));
}

/**
 * Discriminators share the base model's collection, so they must share its counter too.
 * @param {AnyModel} Model
 * @param {Counter} counter
 */
function defaultId(Model, counter) {
  return `${Model.baseModelName || Model.modelName}_${counter.field}`;
}

/**
 * @param {CounterMap} map
 * @param {AnyModel} Model
 * @param {string} id
 * @returns {Counter}
 */
function lookup(map, Model, id) {
  const ids = [...map.values()].map((c) => c.id || defaultId(Model, c));
  const i = ids.indexOf(id);
  if (i !== -1) return [...map.values()][i];
  throw new Error(`mongoose-atomic-counter: unknown counter "${id}" (known: ${ids.join(', ') || 'none'})`);
}

/**
 * Resolves the default id against the model name.
 * @param {AnyModel} Model
 * @param {Counter} counter
 * @returns {ResolvedCounter}
 */
function resolved(Model, counter) {
  return counter.id ? /** @type {ResolvedCounter} */ (counter) : { ...counter, id: defaultId(Model, counter) };
}

/**
 * @param {AnyModel} Model
 * @param {Counter} counter
 * @param {import('mongoose').Document} doc
 * @param {Session} session
 */
async function assign(Model, counter, doc, session) {
  const c = resolved(Model, counter);
  const { key, period } = buildKey(c, doc, true);
  const value = valueAt(c, await increment(Model, c, key, 1, session));
  doc.set(c.field, value);
  if (c.format) doc.set(c.format.field, formatValue(c.format, value, doc, period));
  c.issued.set(doc, { value, txn: txnOf(session) });
}

/**
 * The transaction a write runs in, or null. The driver makes a new object per transaction, so
 * identity tells transactions apart (Mongoose reads `session.transaction` too).
 * @param {Session} session
 */
function txnOf(session) {
  return session?.inTransaction() ? /** @type {any} */ (session).transaction : null;
}

/**
 * Whether `obj` needs a number. A number this plugin assigned inside a transaction that is no
 * longer running is taken again: the transaction was aborted (a committed document is not new),
 * the counter gave the number back and someone else may hold it now.
 * @param {Counter} c
 * @param {any} obj document or raw object that holds the field
 * @param {Session} session
 */
function needsValue(c, obj, session) {
  const current = getPath(obj, c.field);
  if (isEmpty(current)) return true;
  const issued = c.issued.get(obj);
  if (!issued || issued.value !== current) return false; // set by the user, or by another counter
  return issued.txn !== null && issued.txn !== txnOf(session);
}

/**
 * @param {import('mongoose').Schema} schema
 * @param {import('../index').Options} options
 */
function atomicCounter(schema, options) {
  const counter = normalize(options);
  let map = counters.get(schema);
  if (!map) {
    // A cloned schema keeps the original's statics (and their counters) but not our WeakMap entry.
    map = new Map(/** @type {any} */ (schema.statics.nextCounterValue)?.[COUNTERS]);
    counters.set(schema, map);
    installStatics(schema, map);
  }
  const mapKey = counter.id || `\0${counter.field}`;
  if (map.has(mapKey)) {
    throw new Error(`mongoose-atomic-counter: counter "${counter.id || counter.field}" is already on this schema`);
  }
  map.set(mapKey, counter);

  if (counter.disableHooks) return;

  /** @this {any} */
  async function assignOnSave() {
    if (!this.isNew) return;
    if (this.$isSubdocument) {
      if (!isEmpty(this.get(counter.field))) return;
      throw new Error(
        `mongoose-atomic-counter: "${counter.field}" is empty on a subdocument; numbers are assigned to top-level documents only`,
      );
    }
    const Model = this.constructor;
    const session = this.$session() ?? ambientSession(Model);
    if (needsValue(counter, this, session)) await assign(Model, counter, this, session);
  }
  // Validation runs before pre('save'), so assigning there would fail `required: true` on `field`.
  // The save hook covers `validateBeforeSave: false`; the empty-field check prevents a second value.
  schema.pre('validate', assignOnSave);
  schema.pre('save', assignOnSave);

  // Parameters must be declared: Mongoose 8 calls (callback, docs, options) only when the
  // function's arity is > 0, Mongoose 9 calls (docs). The callback is skipped, never called.
  schema.pre(
    'insertMany',
    /**
     * @this {AnyModel}
     * @param {any} a
     * @param {any} [b]
     * @param {any} [c3]
     */
    async function atomicCounterInsertMany(a, b, c3) {
      const [input, opts] = typeof a === 'function' ? [b, c3] : [a, insertManyOptions.getStore()];
      const session = ambientSession(this, opts);
      const docs = Array.isArray(input) ? input : [input];
      const c = resolved(this, counter);
      /** @type {Map<string, { period: string | null, docs: any[] }>} key -> docs needing a value, in input order */
      const groups = new Map();
      for (const doc of docs) {
        if (doc == null) continue;
        // Raw objects are not cast and have no defaults yet: read scope and date values from a cast
        // copy, and write the defaults back so the stored document matches its key.
        const source = opts?.lean || isDocument(doc) ? doc : withDefaults(new this(doc), doc, c);
        if (!needsValue(c, doc, session)) continue;
        const { key, period } = buildKey(c, source, true);
        const group = groups.get(key);
        if (group) group.docs.push(doc);
        else groups.set(key, { period, docs: [doc] });
      }
      for (const [key, { period, docs: group }] of groups) {
        const seq = await increment(this, c, key, group.length, session);
        const values = valuesUpTo(c, seq, group.length);
        group.forEach((doc, i) => {
          setPath(doc, c.field, values[i]);
          if (c.format) setPath(doc, c.format.field, formatValue(c.format, values[i], doc, period));
          c.issued.set(doc, { value: values[i], txn: txnOf(session) });
        });
      }
    },
  );
}

// Mongoose 9 does not pass insertMany's options to pre hooks; the `insertMany` static below
// keeps them here so the hook can use the caller's session.
/** @type {AsyncLocalStorage<{ session?: Session } | undefined>} */
const insertManyOptions = new AsyncLocalStorage();

/**
 * @param {AnyModel} Model
 * @param {{ session?: Session | null }} [opts]
 * @returns {Session}
 */
function ambientSession(Model, opts) {
  if (opts && Object.hasOwn(opts, 'session')) return opts.session ?? undefined;
  // Mongoose's `transactionAsyncLocalStorage` option (connection.transaction() without passing a session).
  return /** @type {any} */ (Model.db).base?.transactionAsyncLocalStorage?.getStore()?.session ?? undefined;
}

/**
 * @param {any} doc
 * @param {string} path
 * @param {unknown} value
 */
function setPath(doc, path, value) {
  if (isDocument(doc)) return doc.set(path, value);
  const parts = path.split('.');
  const last = parts.length - 1;
  let cur = doc;
  for (let i = 0; i < last; i++) {
    cur[parts[i]] ??= {};
    cur = cur[parts[i]];
  }
  cur[parts[last]] = value;
}

/** @param {any} obj */
function isDocument(obj) {
  return typeof obj.set === 'function' && typeof obj.$isNew !== 'undefined';
}

/**
 * Copies the cast values of scope and date paths that `raw` lacks (schema defaults) into `raw`.
 * @param {any} cast
 * @param {any} raw
 * @param {Counter} c
 */
function withDefaults(cast, raw, c) {
  for (const path of c.dateField ? [...c.scope, c.dateField] : c.scope) {
    if (isEmpty(getPath(raw, path)) && !isEmpty(cast.get(path))) setPath(raw, path, cast.get(path));
  }
  return cast;
}

const COUNTERS = Symbol('mongoose-atomic-counter.counters');

// Statics close over `map` so they keep working on schemas Mongoose clones.
/**
 * @param {import('mongoose').Schema} schema
 * @param {CounterMap} map
 */
function installStatics(schema, map) {
  schema.static(
    'insertMany',
    /**
     * @this {AnyModel}
     * @param {unknown} arr
     * @param {any} [options]
     */
    function insertMany(arr, options) {
      let base = Object.getPrototypeOf(this);
      // Guard against calling ourselves if a model's prototype is another model with this static.
      // Mongoose 8/9 discriminators inherit from Model directly, so this never runs there.
      /* v8 ignore next */
      while (base.insertMany === insertMany) base = Object.getPrototypeOf(base);
      return insertManyOptions.run(options, () => base.insertMany.call(this, arr, options));
    },
  );

  schema.method(
    'setNext',
    /** @this {any} @param {string} id @param {...unknown} rest */
    async function setNext(id, ...rest) {
      rejectCallback('setNext', [id, ...rest]);
      await assign(
        this.constructor,
        lookup(map, this.constructor, id),
        this,
        this.$session() ?? ambientSession(this.constructor),
      );
      return this.save();
    },
  );

  schema.static(
    'nextCounterValue',
    /**
     * @this {AnyModel}
     * @param {string} id
     * @param {object | null} [scopeValues]
     * @param {{ session?: Session }} [options]
     * @param {...unknown} rest
     */
    async function nextCounterValue(id, scopeValues, options, ...rest) {
      rejectCallback('nextCounterValue', [id, scopeValues, options, ...rest]);
      const c = resolved(this, lookup(map, this, id));
      return valueAt(c, await increment(this, c, buildKey(c, scopeValues).key, 1, options?.session));
    },
  );
  /** @type {any} */ (schema.statics.nextCounterValue)[COUNTERS] = map;

  schema.static(
    'reserveCounterValues',
    /**
     * @this {AnyModel}
     * @param {string} id
     * @param {object | null | undefined} scopeValues
     * @param {number} count
     * @param {{ session?: Session }} [options]
     * @param {...unknown} rest
     */
    async function reserveCounterValues(id, scopeValues, count, options, ...rest) {
      rejectCallback('reserveCounterValues', [id, scopeValues, count, options, ...rest]);
      if (!Number.isSafeInteger(count) || count < 1) {
        throw new RangeError('mongoose-atomic-counter: `count` must be a positive integer');
      }
      const c = resolved(this, lookup(map, this, id));
      const seq = await increment(this, c, buildKey(c, scopeValues).key, count, options?.session);
      return valuesUpTo(c, seq, count);
    },
  );

  schema.static(
    'currentCounterValue',
    /** @this {AnyModel} @param {string} id @param {object} [scopeValues] @param {...unknown} rest */
    async function currentCounterValue(id, scopeValues, ...rest) {
      rejectCallback('currentCounterValue', [id, scopeValues, ...rest]);
      const c = resolved(this, lookup(map, this, id));
      const doc = await countersCollection(this, c).findOne({ _id: buildKey(c, scopeValues).key });
      return doc ? valueAt(c, doc.seq) : null;
    },
  );

  schema.static(
    'resetCounter',
    /** @this {AnyModel} @param {string} id @param {object | null} [scopeValues] @param {number} [value] @param {...unknown} rest */
    async function resetCounter(id, scopeValues, value, ...rest) {
      rejectCallback('resetCounter', [id, scopeValues, value, ...rest]);
      const c = resolved(this, lookup(map, this, id));
      const coll = countersCollection(this, c);
      let seq = 0;
      if (value != null) {
        if (typeof value !== 'number') throw new TypeError('mongoose-atomic-counter: `value` must be a number');
        seq = (value - c.start) / c.step + 1;
        if (!Number.isSafeInteger(seq) || seq < 0) {
          throw new RangeError(
            `mongoose-atomic-counter: ${value} is not a value counter "${c.id}" can issue (start ${c.start}, step ${c.step})`,
          );
        }
      }
      // Without scope values: a plain reset clears every key (all scopes and periods); a reset to a
      // value updates every existing key of a scoped counter, or the one current key otherwise.
      if (scopeValues == null && (value == null || c.scope.length)) {
        const filter = { _id: { $regex: `^${escapeRegex(c.id)}(\\||$)` } };
        if (seq === 0) await coll.deleteMany(filter);
        else await coll.updateMany(filter, { $set: { seq } });
        return;
      }
      const { key } = buildKey(c, scopeValues);
      if (seq === 0) await coll.deleteOne({ _id: key });
      else await coll.updateOne({ _id: key }, { $set: { seq } }, { upsert: true });
    },
  );
}

module.exports = atomicCounter;
// Written this way so Node can detect the named export for `import { atomicCounter }` in ESM.
module.exports.atomicCounter = atomicCounter;
