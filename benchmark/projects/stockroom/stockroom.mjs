import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { inventory, units } from './catalog.mjs';
import { Desk } from './holds.mjs';
import { report } from './report.mjs';

const label = 'North desk';

export function processOrders({ stock, operations, limit = 0 }) {
  const desk = new Desk(inventory(stock));
  const events = operations.map(operation => desk.apply(operation));
  return report(label, events, desk.available, units(limit, 0));
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  for await (const line of createInterface({ input: process.stdin })) {
    try {
      console.log(JSON.stringify(processOrders(JSON.parse(line))));
    } catch {
      console.log(JSON.stringify({ error: 'invalid request' }));
    }
  }
}
