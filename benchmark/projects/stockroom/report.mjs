export function report(label, events, inventory, limit) {
  const low = [];
  for (const [code, count] of inventory) {
    if (count <= limit) low.push(code);
  }
  return { label, events, available: Object.fromEntries(inventory), low: low.sort() };
}
