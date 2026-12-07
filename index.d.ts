import type { ClientSession, Schema } from 'mongoose';

declare namespace atomicCounter {
  /** Scope values by path, e.g. `{ company: companyId }`. A document works too. */
  type ScopeValues = Record<string, unknown>;

  interface FormatOptions<TDoc = Record<string, unknown>> {
    /** Path that receives the formatted string. */
    field: string;
    /**
     * Text before the number. In a string, `{period}` is replaced with the counter's period
     * (e.g. `'INV-{period}-'` gives `'INV-2026-'`). A function gets the document and `{ period }`. Default `''`.
     */
    prefix?: string | ((doc: TDoc, info: FormatInfo) => string);
    /** Left-pad the number with zeros to this length. Default `0`. */
    pad?: number;
    /** Full control: returns the string to store. Overrides `prefix` and `pad`. */
    fn?: (value: number, doc: TDoc, info: FormatInfo) => string;
  }

  interface FormatInfo {
    /** The period of the counter key ('2026', '2026-03' or '2026-03-14'), or `null` without `resetEvery`. */
    period: string | null;
  }

  interface CallOptions {
    /** Run the increment in this session, so it rolls back with the transaction. */
    session?: ClientSession;
  }

  interface Options<TDoc = Record<string, unknown>> {
    /** Path that receives the number. */
    field: string;
    /** Counter id. Default `<modelName>_<field>`. Required with `scope`. Must not contain `|`. */
    id?: string;
    /** First value. Default 1. */
    start?: number;
    /** Positive integer added for each value. Default 1. */
    step?: number;
    /** Paths whose values each get an independent sequence. */
    scope?: string[];
    /** Start a new sequence each period. */
    resetEvery?: 'year' | 'month' | 'day';
    /** IANA time zone used to compute the period. Default `'UTC'`. */
    timezone?: string;
    /**
     * Date path that decides the period (e.g. the invoice date), instead of the clock.
     * Needs `resetEvery`. A document without a value fails to save.
     */
    dateField?: string;
    /** Clock used to compute the period. Default `() => new Date()`. */
    now?: () => Date;
    /** Also write a formatted string to a second path. */
    format?: FormatOptions<TDoc>;
    /** Counters collection. Default `'counters'`. */
    collection?: string;
    /** Do not assign values on save/insertMany; use `setNext` or `nextCounterValue`. Default false. */
    disableHooks?: boolean;
  }

  interface Statics {
    /** Consumes and returns the next value, without a document. */
    nextCounterValue(id: string, scopeValues?: ScopeValues | null, options?: CallOptions): Promise<number>;
    /** Consumes `count` contiguous values in one operation and returns them in order. */
    reserveCounterValues(
      id: string,
      scopeValues: ScopeValues | null | undefined,
      count: number,
      options?: CallOptions,
    ): Promise<number[]>;
    /** Last value issued for this key, or `null` if none. Does not consume a value. */
    currentCounterValue(id: string, scopeValues?: ScopeValues): Promise<number | null>;
    /**
     * Resets one key (with `scopeValues`) or every key of the counter (without).
     * With `value`, that becomes the last issued value (the next is `value + step`);
     * without, the next value is `start`.
     */
    resetCounter(id: string, scopeValues?: ScopeValues | null, value?: number): Promise<void>;
  }

  interface Methods {
    /** Assigns the next value of counter `id` (even if the field is set) and saves. */
    setNext<T>(this: T, id: string): Promise<T>;
  }

  const atomicCounter: (schema: Schema, options: Options) => void;
}

declare function atomicCounter(schema: Schema, options: atomicCounter.Options): void;

export = atomicCounter;
