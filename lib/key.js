/**
 * @typedef {import('../index').Options['resetEvery'] & string} Period
 * @typedef {object} Counter Normalized plugin options.
 * @property {string} field
 * @property {string} [id] Unset until resolved against the model name.
 * @property {number} start
 * @property {number} step
 * @property {string[]} scope
 * @property {Period | null} resetEvery
 * @property {string} timezone
 * @property {string | null} dateField
 * @property {() => Date} now
 * @property {import('../index').FormatOptions | null} format
 * @property {string} collection
 * @property {boolean} disableHooks
 * @property {WeakMap<object, { value: number, txn: object | null }>} issued Values this counter assigned, by document or raw object, with the transaction they were taken in.
 * @typedef {Counter & { id: string }} ResolvedCounter
 */

/** @type {Record<Period, number>} */
const PERIODS = { year: 1, month: 2, day: 3 };

/**
 * Reads a dotted path from a document or a plain object.
 * @param {any} obj
 * @param {string} path
 * @returns {any}
 */
function getPath(obj, path) {
  if (obj == null) return undefined;
  if (typeof obj.get === 'function' && typeof obj.$isNew !== 'undefined') return obj.get(path);
  let cur = obj;
  for (const part of path.split('.')) {
    if (cur == null) return undefined;
    cur = cur[part];
  }
  return cur;
}

/**
 * @param {any} value
 * @returns {string | null} null when the value cannot identify a scope (array, plain object)
 */
function scopePart(value) {
  // Populated refs and ObjectIds both reduce to the id's string form.
  const v = value?._id ?? value;
  if (v instanceof Date) return encodeURIComponent(v.toISOString());
  // Arrays and plain objects would stringify to ambiguous text; BSON values (ObjectId, Decimal128) do not.
  if (typeof v === 'object' && !v._bsontype) return null;
  return encodeURIComponent(String(v));
}

/**
 * Returns 'YYYY', 'YYYY-MM' or 'YYYY-MM-DD' for `date` in `timezone`.
 * @param {Date} date
 * @param {Period} resetEvery
 * @param {string} timezone
 */
function bucket(date, resetEvery, timezone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const get = (/** @type {Intl.DateTimeFormatPartTypes} */ type) => parts.find((p) => p.type === type)?.value;
  return [get('year'), get('month'), get('day')].slice(0, PERIODS[resetEvery]).join('-');
}

/**
 * The period a value belongs to: from `dateField` when set and present, else from the clock.
 * @param {ResolvedCounter} counter
 * @param {any} source
 * @param {boolean} requireDate true for documents: a missing date must not silently fall back to now.
 * @returns {string | null}
 */
function periodOf(counter, source, requireDate) {
  if (!counter.resetEvery) return null;
  let date = counter.now();
  if (counter.dateField) {
    const raw = getPath(source, counter.dateField);
    if (raw != null && raw !== '') date = raw instanceof Date ? raw : new Date(raw);
    else if (requireDate) {
      throw new Error(
        `mongoose-atomic-counter: counter "${counter.id}" needs a value for date field "${counter.dateField}"`,
      );
    }
    if (Number.isNaN(date.getTime())) {
      throw new Error(`mongoose-atomic-counter: counter "${counter.id}" got an invalid date in "${counter.dateField}"`);
    }
  }
  return bucket(date, counter.resetEvery, counter.timezone);
}

/**
 * Builds the counter key `id|field=value|...|period` and returns it with its period.
 * `source` is a document, a plain object or a scope-values object.
 * @param {ResolvedCounter} counter
 * @param {any} source
 * @param {boolean} [requireDate]
 * @returns {{ key: string, period: string | null }}
 */
function buildKey(counter, source, requireDate = false) {
  let key = counter.id;
  for (const path of counter.scope) {
    const value = getPath(source, path);
    if (value == null || value === '') {
      throw new Error(`mongoose-atomic-counter: counter "${counter.id}" needs a value for scope field "${path}"`);
    }
    const part = scopePart(value);
    if (part === null) {
      throw new TypeError(
        `mongoose-atomic-counter: scope field "${path}" of counter "${counter.id}" must be a single value (string, number, boolean, date or ObjectId)`,
      );
    }
    key += `|${path}=${part}`;
  }
  const period = periodOf(counter, source, requireDate);
  if (period) key += `|${period}`;
  return { key, period };
}

module.exports = { buildKey, bucket, getPath, PERIODS };
