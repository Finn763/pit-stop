import assert from 'node:assert/strict';
import { survey } from './atlas.mjs';

const files = { 'src/index.js':"import './cart.js'", 'src/cart.js':'', 'docs/help.txt':'' };
for (const [metric, value] of Object.entries({ entries:1, scanned:2, callers:1, uncovered:1 })) {
  assert.deepEqual(survey({ files, metric }), { label:'North desk', value });
}
assert.deepEqual(survey({ files, scope:['docs'], metric:'selected' }), { label:'North desk', value:1 });
