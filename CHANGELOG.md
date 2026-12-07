# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/).

## [1.0.0] - 2026-12-07

### Added

- Plugin with `field`, `id`, `start`, `step`, `scope`, `resetEvery`, `timezone`, `now`, `format`, `collection` and `disableHooks` options.
- Values assigned in async `pre('save')` and `pre('insertMany')` hooks, with one atomic `$inc` per counter key.
- Transaction support through the document or call session, and through Mongoose's `transactionAsyncLocalStorage`.
- `doc.setNext()`, `Model.nextCounterValue()`, `Model.currentCounterValue()` and `Model.resetCounter()`. They reject callback arguments with a `TypeError`.
- `dateField` option: with `resetEvery`, the period comes from a date in the document (e.g. the invoice date) instead of the clock.
- The counter period is available to `format`: `{period}` in a `prefix` string, and `{ period }` as an argument to `prefix` and `fn`.
- `Model.reserveCounterValues()` takes several contiguous values in one operation.
- `nextCounterValue()` and `reserveCounterValues()` accept `{ session }`.
- Values are assigned in `pre('validate')` (with `pre('save')` as a fallback), so the numbered field can be `required: true`.
- TypeScript declarations.
- Support for Mongoose 8 and 9 on Node.js 22.12 and later, tested on Node.js 22, 24 and 26 and on MongoDB 6.0, 7.0, 8.0 and 8.2.
