# Fixing a function that subtracts instead of adding

**English** · [简体中文](before-after.zh-CN.md)

Run this from the source checkout with Node.js 22+, npm and Git.

```sh
npm run smoke:package
```

[The executable example](../scripts/smoke-package.mjs) creates and removes its own temporary home, package cache and Git project. It installs the packed release offline, checks a no-op update, removes its temporary npm cache, probes the installed locator, resumes in a new process and uninstalls after checking delivery. It supplies trusted local execution permission only to the small, self-contained demonstration. No package is published.

## Reproduction

The project exports a sum function. Its documented caller expects `sum(2, 3)` to return `5`.

```diff
-exports.sum = (a, b) => a - b
+exports.sum = (a, b) => a + b
```

The example first verifies that missing authorization leaves an inspectable candidate. It discards that test candidate explicitly and performs an authorized repair in another run. Both runs keep the staged version, an unstaged user comment and an untracked note intact.

The demonstration uses a private check with an active assertion.

```js
const assert = require('node:assert/strict')
assert.equal(require('./calc.js').sum(2, 3), 5)
```

The command makes the same proposal as the [protocol example](../skills/pit-stop/references/engine.md). It checks the original file before delivery. The regression fails on the original and passes on the new version. The final combination must also pass. The temporary check never appears in the project. To require a second delivery with the Linux restricted backend, set `PIT_STOP_REQUIRE_RESTRICTED=1` when running the smoke command.

## Inspect the evidence

A normal host-led run keeps its report and patch outside the project. Use the trusted CLI, the actual run ID and the original project location.

```sh
node bin/pit-stop.mjs report RUN --project PROJECT --markdown
node bin/pit-stop.mjs show RUN sum --project PROJECT
node bin/pit-stop.mjs patch RUN sum --project PROJECT
```

A candidate can be rechecked and applied in an authorized restricted environment.

```sh
node bin/pit-stop.mjs recheck RUN sum --project PROJECT --grant execute
node bin/pit-stop.mjs apply RUN sum --project PROJECT --grant execute,write
```

If execution, review or metadata inspection is unavailable, the report names the blocker. Inspect the candidate, restore the missing conditions and recheck it. A changed approval ticket requires a new review. Use `drop RUN sum` only when intentionally discarding the saved proposal.

This check covers the sum function in the demonstration project. A real project needs its own regression tests.
