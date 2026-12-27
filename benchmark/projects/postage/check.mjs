import assert from 'node:assert/strict';
import { quote } from './postage.mjs';

assert.deepEqual(quote({ parcels: [{ zone: 'local', grams: 500 }] }),
  { label: 'North desk', items: [400], total: 400 });
assert.deepEqual(quote({ parcels: [{ zone: 'remote', grams: 1000 }], express: true }),
  { label: 'North desk', items: [1270], total: 1270 });
assert.throws(() => quote({ parcels: [] }));
