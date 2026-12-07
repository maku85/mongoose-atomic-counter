# Contributing

Thanks for helping. Bug reports with a small reproduction are as valuable as code.

## Clean-room rule (read this first)

This project is an independent, MIT-licensed implementation. [`mongoose-sequence`](https://www.npmjs.com/package/mongoose-sequence) is licensed under GPL-2.0, and code derived from it cannot be part of this package.

- **Do not read, copy or adapt the source code of `mongoose-sequence`** (from GitHub, npm, unpkg, `node_modules` or anywhere else) when working on this project.
- You may read its public README, for example to describe its options in the migration guide.
- If you have studied its source in the past, say so in your pull request, and describe your change in terms of behavior rather than of how that package does it.

By opening a pull request you confirm that your contribution is your own work and can be released under the MIT license.

## Setup

Requirements: Node.js 22.12 or later, and pnpm. The exact pnpm version is pinned in the `packageManager` field of `package.json`; a recent pnpm switches to it automatically.

```sh
pnpm install
pnpm test        # Vitest; starts an in-memory MongoDB replica set
pnpm coverage    # tests with coverage; fails below 100%
pnpm lint        # Biome (lint and formatting); `pnpm exec biome check --write .` fixes most issues
pnpm typecheck   # tsc over lib/ (JSDoc) and the type declarations
```

The first `pnpm install` downloads a MongoDB binary for `mongodb-memory-server`. To run the tests against your own server instead, set `MONGODB_URI` (it must be a replica set, because some tests use transactions):

```sh
MONGODB_URI="mongodb://localhost:27017/?replicaSet=rs0" pnpm test
```

To test another MongoDB version, set `MONGOMS_VERSION`, e.g. `MONGOMS_VERSION=7.0.48 pnpm test`. CI also runs the suite on Mongoose 8 and 9, Node.js 22, 24 and 26, and MongoDB 6.0, 7.0 and 8.0.

## Code

- Plain CommonJS JavaScript in `lib/`, no build step. Types are checked from JSDoc annotations and `index.d.ts`. Update `index.d.ts` when the public API changes.
- Mongoose 9 middleware rules: hooks are `async` functions that throw on error. Never accept or call `next`, and never pass callbacks to Mongoose APIs. CI fails if `next(` or `function (next` appears in `index.js` or `lib/`.
- No runtime dependencies. `mongoose` is a peer dependency.
- Every change needs tests. Coverage must stay at 100%. If a line truly cannot be reached, explain why in a comment next to a `/* v8 ignore next */`.
- Each test file gets its own database (see `test/helpers.mjs`), because test files run in parallel.
- The files in `examples/` run as part of the test suite (`test/examples.test.mjs`) and check their own results. Keep them working, and keep the README's TypeScript example in step with `test/types.readme.check.ts`.

## Changes to stored data

The counters collection is a stored format: the counter key (`id|field=value|period`) and the meaning of `seq` (how many values were issued). Changing either one breaks existing databases, so it needs a major version and a migration note. Point it out in your pull request.

## Pull requests

- Keep them focused: one fix or feature per pull request.
- Add an entry under `Unreleased` in `CHANGELOG.md` for anything users would notice.
- Update `README.md` when behavior or options change.
- Make sure `pnpm lint`, `pnpm typecheck` and `pnpm coverage` pass.

## Reporting bugs

Open an issue with the bug report form. Include your Mongoose, Node.js and MongoDB versions and a small reproduction. For security problems, follow [SECURITY.md](SECURITY.md) instead.
