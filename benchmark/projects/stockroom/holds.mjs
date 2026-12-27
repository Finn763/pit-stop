import { requirements, sku, units } from './catalog.mjs';

export class Desk {
  constructor(available) {
    this.available = available;
    this.orders = new Map();
  }

  deposit(code, count) {
    const before = this.available.get(code) ?? 0;
    this.available.set(code, units(before + count, 0));
  }

  reserve(id, lines) {
    const needs = requirements(lines);
    if (this.orders.has(id)) return 'duplicate';
    for (const [code, count] of needs) {
      if ((this.available.get(code) ?? 0) < count) return 'short';
    }
    for (const [code, count] of needs) {
      this.available.set(code, this.available.get(code) - count);
    }
    this.orders.set(id, { needs, open: true });
    return 'held';
  }

  apply({ op, id, lines, sku: code, units: count }) {
    if (op === 'restock') {
      this.deposit(sku(code), units(count));
      return 'added';
    }
    if (typeof id !== 'string' || !id.length) throw new Error('id');
    if (op === 'reserve') return this.reserve(id, lines);
    if (op !== 'ship' && op !== 'cancel') throw new Error('operation');
    const order = this.orders.get(id);
    if (!order?.open) return 'unknown';
    order.open = false;
    if (op === 'ship') return 'shipped';
    for (const [item, amount] of order.needs) {
      this.deposit(item, amount);
    }
    return 'released';
  }
}
