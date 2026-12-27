import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { mapProject } from '../../../engine/map.mjs';

const label = 'North desk';

export function survey({ files, metric, scope = [], reviewed = [] }) {
  const { coverage, modules } = mapProject(Object.keys(files), {
    read: name => files[name], scope, deep: reviewed,
  });
  const sum = field => modules.reduce((n, m) => n + m[field], 0);
  const metrics = {
    selected: coverage.inScope,
    scanned: coverage.scanned,
    reviewed: coverage.deep,
    uncovered: coverage.uncovered,
    modules: modules.length,
    entries: sum('entrypointCount'),
    tests: sum('testCount'),
    tested: sum('linkedSources'),
    declared: sum('dependencyCount'),
    callers: sum('callers'),
    critical: sum('critical'),
  };
  if (!Object.hasOwn(metrics, metric)) throw new Error('Unknown metric');
  return { label, value: metrics[metric] };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  for await (const line of createInterface({ input: process.stdin })) {
    try {
      console.log(JSON.stringify(survey(JSON.parse(line))));
    } catch {
      console.log(JSON.stringify({ error: 'invalid request' }));
    }
  }
}
