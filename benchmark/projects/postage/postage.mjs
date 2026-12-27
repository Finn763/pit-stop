import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

const label = 'North desk';
const rates = new Map([['local', 400], ['regional', 650], ['remote', 900]]);

function price({ zone, grams }) {
  if (!rates.has(zone) || !Number.isInteger(grams) || grams < 1 || grams > 30000) {
    throw new RangeError('parcel');
  }
  const blocks = Math.max(1, Math.ceil(grams / 500));
  return rates.get(zone) + (blocks - 1) * 120;
}

export function quote({ parcels, express = false }) {
  if (!Array.isArray(parcels) || !parcels.length || typeof express !== 'boolean') {
    throw new TypeError('shipment');
  }
  const items = parcels.map(parcel => price(parcel) + (express ? 250 : 0));
  const bulk = parcels.length >= 3 ? 100 : 0;
  const total = items.reduce((sum, item) => sum + item, 0) - bulk;
  return { label, items, total };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  for await (const line of createInterface({ input: process.stdin })) {
    try {
      console.log(JSON.stringify(quote(JSON.parse(line))));
    } catch {
      console.log(JSON.stringify({ error: 'invalid request' }));
    }
  }
}
