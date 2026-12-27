'use strict';

// A fork can use fd 3 for IPC. Never send evidence from inherited preloads.
if (!require('node:worker_threads').isMainThread || process.send) return;

const { writeSync } = require('node:fs');

// The --test coordinator owns fd 3. Node starts one subprocess per file,
// routing each child's stderr through the reporter with its entry filename.
if (process.execArgv.includes('--test')) {
  const { tap } = require('node:test/reporters');
  const { relative } = require('node:path');
  const channel = require('node:crypto').randomBytes(24).toString('hex');
  process.env.PIT_STOP_OBSERVER = channel;

  module.exports = async function* report(source) {
    const counts = new Map();
    let empty = 0, invalid = false;
    async function* events() {
      for await (const event of source) {
        const { type, data } = event;
        const offset = type === 'test:stderr' ? data.message.indexOf(channel) : -1;
        if (offset !== -1) {
          // Node can coalesce the final unterminated diagnostic with our line.
          if (offset) yield { type, data: { ...data, message: data.message.slice(0, offset) } };
          const value = data.message.slice(offset + channel.length);
          if (!/^\d{1,15}\n$/.test(value) || counts.get(data.file) !== null) invalid = true;
          else counts.set(data.file, Number(value));
          continue;
        }
        // Node reports the file itself as a pass when it registered no tests.
        // A plain assertion script is useful evidence, an empty load is not.
        if (data.nesting === 0 && data.line === 1 && data.column === 1 && data.file &&
            data.name === relative(process.cwd(), data.file)) {
          if (type === 'test:dequeue') counts.set(data.name, null);
          if (type === 'test:pass' && counts.get(data.name) === 0) empty++;
        }
        yield event;
      }
    }
    yield* tap(events());
    let total = 0;
    for (const count of counts.values()) {
      if (count === null) return;
      total += count;
    }
    if (!invalid && counts.size) writeSync(3, total + ':' + empty + '\n');
  };
  return;
}

const channel = process.env.PIT_STOP_OBSERVER;
delete process.env.PIT_STOP_OBSERVER;

// V8 counts actual calls, including callable CommonJS and ESM default exports.
// Leave the assert functions, their identities and their stack traces intact.
const { Session } = require('node:inspector');
const names = new Set(['assert', 'strict', 'ok', 'fail', 'ifError', 'equal', 'notEqual',
  'strictEqual', 'notStrictEqual', 'deepEqual', 'notDeepEqual', 'deepStrictEqual',
  'notDeepStrictEqual', 'partialDeepStrictEqual', 'match', 'doesNotMatch', 'throws',
  'doesNotThrow', 'rejects', 'doesNotReject']);

const session = new Session();
session.connect();
session.post('Profiler.enable');
session.post('Profiler.startPreciseCoverage', { callCount: true, detailed: false });
process.on('exit', () => {
  session.post('Profiler.takePreciseCoverage', (error, data) => {
    if (error) return;
    let count = 0;
    for (const script of data.result) {
      // TestContext.assert.ok calls innerOk directly instead of node:assert.ok.
      const context = script.url === 'node:internal/test_runner/test';
      if (!context && script.url !== 'node:assert') continue;
      for (const fn of script.functions) {
        if (context ? fn.functionName === 'ok' : names.has(fn.functionName)) count += fn.ranges[0].count;
      }
    }
    if (channel) writeSync(2, channel + count + '\n');
    else writeSync(3, count + '\n');
  });
  session.disconnect();
});
