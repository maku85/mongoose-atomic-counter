import { MongoMemoryReplSet } from 'mongodb-memory-server';

// Set MONGODB_URI to use an external server (it must be a replica set for the transaction test).
export default async function setup(project) {
  if (process.env.MONGODB_URI) {
    project.provide('mongoUri', process.env.MONGODB_URI);
    return;
  }
  const replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  project.provide('mongoUri', replSet.getUri());
  return () => replSet.stop();
}
