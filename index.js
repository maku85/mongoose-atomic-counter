const atomicCounter = require('./lib/plugin');

module.exports = atomicCounter;
// Written this way so Node detects the named export for `import { atomicCounter }` in ESM.
// Not type-checked (see tsconfig.json): index.d.ts describes this module.
module.exports.atomicCounter = atomicCounter;
