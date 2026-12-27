import assert from 'node:assert/strict';
import { processOrders } from './stockroom.mjs';

const order = { op: 'reserve', id: 'desk', lines: [{ sku: 'A', units: 2 }] };
assert.deepEqual(processOrders({ stock: { A: 3 }, operations: [order, { op: 'ship', id: 'desk' }] }),
  { label: 'North desk', events: ['held', 'shipped'], available: { A: 1 }, low: [] });
assert.deepEqual(processOrders({ stock: { A: 1 }, operations: [order] }).events, ['short']);
assert.throws(() => processOrders({ stock: { A: -1 }, operations: [] }));
