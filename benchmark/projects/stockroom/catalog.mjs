export function units(value, minimum = 1) {
  if (!Number.isSafeInteger(value) || value < minimum) throw new RangeError('quantity');
  return value;
}

export function sku(code) {
  if (typeof code !== 'string' || !/^[A-Z][A-Z0-9]*$/.test(code)) throw new Error('sku');
  return code;
}

export function inventory(stock) {
  if (!stock || typeof stock !== 'object' || Array.isArray(stock)) throw new Error('stock');
  const result = new Map();
  for (const [code, count] of Object.entries(stock)) result.set(sku(code), units(count, 0));
  return result;
}

export function requirements(lines) {
  if (!Array.isArray(lines) || !lines.length) throw new Error('lines');
  const needs = new Map();
  for (const line of lines) {
    const code = sku(line.sku);
    const count = units(line.units);
    needs.set(code, units(count + (needs.get(code) ?? 0)));
  }
  return needs;
}
