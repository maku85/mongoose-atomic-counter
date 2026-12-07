import atomicCounter from 'mongoose-atomic-counter';
import { expect, it } from 'vitest';
import { mongoose, useDb } from './helpers.mjs';

const db = useDb(import.meta.url);

it('an aborted transaction does not consume a number', async () => {
  const s = new mongoose.Schema({ n: Number });
  s.plugin(atomicCounter, { field: 'n', id: 'tx' });
  const M = db.conn.model('Tx', s);
  await M.createCollection();
  await db.conn.createCollection('counters');
  expect((await M.create({})).n).toBe(1);

  const session = await db.conn.startSession();
  session.startTransaction();
  const [inTx] = await M.create([{}], { session });
  await M.insertMany([{}, {}], { session });
  expect(inTx.n).toBe(2);
  await session.abortTransaction();
  await session.endSession();

  expect(await M.currentCounterValue('tx')).toBe(1);
  expect((await M.create({})).n).toBe(2);
});

it('a committed transaction keeps its numbers', async () => {
  const s = new mongoose.Schema({ n: Number });
  s.plugin(atomicCounter, { field: 'n', id: 'tx2' });
  const M = db.conn.model('Tx2', s);
  await M.createCollection();
  await db.conn.transaction(async (session) => {
    await M.create([{}], { session });
  });
  expect(await M.currentCounterValue('tx2')).toBe(1);
});

it("rolls back with Mongoose's transactionAsyncLocalStorage (no explicit session)", async () => {
  mongoose.set('transactionAsyncLocalStorage', true);
  try {
    const s = new mongoose.Schema({ n: Number });
    s.plugin(atomicCounter, { field: 'n', id: 'tx3' });
    const M = db.conn.model('Tx3', s);
    await M.createCollection();
    await M.create({});
    await expect(
      db.conn.transaction(async () => {
        await M.create({});
        await M.insertMany([{}, {}]);
        throw new Error('abort');
      }),
    ).rejects.toThrow('abort');
    expect(await M.currentCounterValue('tx3')).toBe(1);
  } finally {
    mongoose.set('transactionAsyncLocalStorage', false);
  }
});

it('nextCounterValue and reserveCounterValues roll back with the session they get', async () => {
  const s = new mongoose.Schema({ n: Number });
  s.plugin(atomicCounter, { field: 'n', id: 'tx4', disableHooks: true });
  const M = db.conn.model('Tx4', s);
  await M.createCollection();
  expect(await M.nextCounterValue('tx4')).toBe(1);
  const session = await db.conn.startSession();
  session.startTransaction();
  expect(await M.nextCounterValue('tx4', null, { session })).toBe(2);
  expect(await M.reserveCounterValues('tx4', null, 3, { session })).toEqual([3, 4, 5]);
  await session.abortTransaction();
  await session.endSession();
  expect(await M.currentCounterValue('tx4')).toBe(1);
});
