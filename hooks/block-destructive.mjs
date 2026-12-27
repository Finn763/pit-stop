#!/usr/bin/env node
// PreToolUse receives untrusted JSON. Only fixed refusal reasons reach stderr.

async function readInput() {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 1024 * 1024) throw new Error();
    chunks.push(chunk);
  }
  return new TextDecoder('utf8', { fatal: true }).decode(Buffer.concat(chunks));
}

let reason;
try {
  if (Number(process.versions.node.split('.')[0]) < 22) throw new Error();
  const { blockReason } = await import('./guard.mjs');
  reason = blockReason(await readInput());
} catch {
  reason = 'Guard unavailable or input unreadable. Check Node.js 22+ and the hook files.';
}
if (reason) {
  console.error('BLOCKED by pit-stop. ' + reason);
  process.exitCode = 2;
}
