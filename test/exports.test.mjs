import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import atomicCounter, { atomicCounter as named } from 'mongoose-atomic-counter';
import { expect, it } from 'vitest';

it('exports the plugin as default and as a named export', () => {
  expect(typeof atomicCounter).toBe('function');
  expect(named).toBe(atomicCounter);
  expect(createRequire(import.meta.url)('mongoose-atomic-counter')).toBe(atomicCounter);
});

// Vitest resolves imports its own way: check what plain Node sees, which is what users get.
it('Node detects the named export in ESM and blocks deep imports', () => {
  const run = (code) =>
    execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' }).trim();
  const keys = run("import * as m from 'mongoose-atomic-counter'; console.log(Object.keys(m).join(','))").split(',');
  expect(keys).toEqual(expect.arrayContaining(['atomicCounter', 'default']));
  expect(() => run("await import('mongoose-atomic-counter/lib/plugin.js')")).toThrow(/ERR_PACKAGE_PATH_NOT_EXPORTED/);
});
