import path from 'node:path';
import mongoose from 'mongoose';
import { afterAll, beforeAll, inject } from 'vitest';

// One database per test file, so parallel files never share counters.
export function useDb(fileUrl) {
  const ctx = {};
  const dbName = `mac_${path.basename(new URL(fileUrl).pathname).replace(/\W/g, '_')}`;
  beforeAll(async () => {
    ctx.conn = await mongoose.createConnection(inject('mongoUri'), { dbName }).asPromise();
    await ctx.conn.dropDatabase();
  });
  afterAll(async () => {
    await ctx.conn?.dropDatabase();
    await ctx.conn?.close();
  });
  return ctx;
}

export { mongoose };
