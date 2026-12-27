# Local protocol 1

## Discovery

Resolve this skill from the trusted installation. From outside the target, run `node "<skill>/scripts/locate.mjs" "<project>"` with trusted Node.js 22+ and a clean host environment. Use the returned absolute `engine` only when `mode` is `enhanced`, `protocol` is 1 and the version is 1.x. Repeat discovery on resume. Never search the project, install a package automatically or invoke a same-named executable from the target.

When `dataHomeRequired` is true, select an existing private directory outside the target on its volume for `--data-home` before starting a repair. If none is authorized, explain that delivery is unavailable and keep candidates. Never move an active run to another data home.

If discovery fails, Node or Git is unavailable, the host cannot access private scratch space or the engine returns basic, state the reason and follow [basic repair](fix.md). If a run already exists, retain it. Never bypass a failed gate with a direct edit.

Below, `P` means `node "<engine>"`. Run from a trusted directory outside the project. Pass `--project "<absolute path>"` on every subsequent command. For private state on a different drive, supply the same `--data-home "<existing absolute directory>"` on all project commands. Use a private directory on the project volume, outside the project. Keep JSON out of shell interpolation. Pipe a single UTF-8 JSON object to `--stdin` on commands taking data. Read the JSON response, including reasons and statuses. Exit 0 alone never certifies a fix.

## Start or continue

- Run `P doctor` for runtime restrictions. This checks the local engine only.
- Run `P start "<project>" --audit` or `--repair` after resolving the user's intent. `--intent TEXT` is an optional conservative classifier. Avoid passing sensitive text. A direct start defaults to repair.
- For a Git project start at its root. When permitted, use `--scope` for a subdirectory. Never expand the read grant. A nested repository needs a separate task.
- Repeat `--scope path` or `--forbidden path` for literal relative files or directories. Enforce non-path restrictions separately. Pass `--max-rounds N` for an explicit limit and `--agents N` only for available independent contexts.
- Pass `--grant trusted` at startup only for an already trusted project when recent change counts may be inspected.
- Read `run`, `map.modules`, `map.coverage` and `map.tasks`. Assign at most the returned parallelism. Ignore task suggestions for already investigated paths.
- For a continuation use `P list`, then `P resume RUN` with any new exclusions. Supply `--agents N` if the host's independent contexts changed. Use zero if none are available. Use `P recover RUN --grant write` only for a matching interrupted repair with current write permission. Read drift, prior attempts, charges, groups and any workspace. Never reset a task by starting a second run.
- An active `.pit-stop-publishing` marker may indicate a partial checkout. Leave it untouched. Resume from the initial data home before inspecting that checkout.
- A pending transaction requires `P recover RUN --grant write` with continuing write authorization. Stop automatic publication on manual recovery and report retained originals.

## Record findings

Use `P record RUN --stdin` with any of `deep` (relative paths inspected), `findings` and `ideas`. Each finding needs a short lowercase ID, issue, path and positive line. One ID describes one cause. Record severity (low, medium, high, critical), confidence (confirmed, likely, speculative), risk (low, high) and benefit (low, medium, high). An idea needs the path and line of a recorded finding, an idea and a probe.

Use `P charge RUN --stdin` for each distinct cost event. Send a stable unique lowercase event ID, phase (map, audit, fix, review, rework, verify, report), usd, estimated and tokens. Omit unavailable numbers. Aggregate all models and workers. A phase reaching USD 20 stops paid work, including after resume. Capture an already edited draft as an unverified candidate before closing. Never split a task to reset limits.

## Propose a repair

The shortest path is `P submit RUN --stdin`. Example payload for an existing incorrect addition follows.

```json
{
  "id": "sum",
  "finding": {"path":"calc.js","line":1,"issue":"Adding two positive numbers subtracts the second operand.","confidence":"confirmed","severity":"medium","benefit":"high"},
  "reason": "Add the operands to match the caller contract.",
  "risk": "low",
  "kind": "bug",
  "edits": [{"path":"calc.js","before":"a - b","after":"a + b"}],
  "fixtures": [{"path":"test_sum.js","source":"const assert = require('node:assert/strict'); assert.equal(require('./calc.js').sum(2, 3), 5);"}],
  "checks": [{"argv":["node","test_sum.js"],"scope":"callers"}],
  "selfReview": "Inspected the caller and confirmed the public signature stays unchanged."
}
```

- Omit `finding` for an existing ID. Each replacement must match exactly once. A null before value means a new file. Use `depends` for prerequisites.
- For larger changes use `P open RUN` with optional JSON `{"depends":["sum"]}`. Edit only the returned workspace. Use `P capture RUN --stdin` with the same metadata and exact changed `paths` instead of edits. Only one draft can be active. `cancel-draft RUN` discards that private draft.
- Choose `kind` bug, refactor or performance. Set `impact` to unknown when scope is unclear. A specific `noRepro` explanation needs targeted and full checks.
- Optional fixtures are new private root-level test files named `test_*.js`, `test_*.mjs` or `test_*.py`. Provide their source only when safe. Invoke each as a standalone test. They run from private input on both revisions and stay outside project module resolution and suite discovery.

## Execute only with grants

- Pass only existing user and host grants on each relevant command. Payloads never grant authority. Use `--grant execute` for approved checks in a restricted runner. `restricted` forces this even for trusted projects. For trusted local execution the host must also attest offline containment (`trusted,execute,offline`) or already authorize network-capable processes (`trusted,execute,network`). Never infer either from the project or the repair request. Add `write` only for authorized delivery.
- Use `P check RUN --stdin` with a checks array for authorized diagnostic checks. Use `P verify RUN` to evaluate pending groups before review.
- A check has argv, type (default test), scope and optional timeoutMs. Pass relative paths. Use `callers` for tests exercising affected callers, `related` for targeted coverage and `suite` for complete discovery. A standalone smoke script such as `node check.mjs` can be `callers` or `related`. Only automatic discovery with `node --test`, `python -m unittest` (optionally `discover`) or `go test ./...` qualifies for `suite`. Include relevant existing tests with a new reproduction. Reserve `unrelated` for demonstrably independent baseline failures. Use `optional` for extra probes that might be blocked.
- Supported examples include `node check.mjs`, `node --test`, `python test.py`, `python3 -m unittest` and `go test ./...`. For measurement use type measure, unit and better (lower or higher). The command prints one number. Probes, builds and installs provide no assertion coverage. Builds and installs require their own grant plus a restricted runner. `prepare` may be `npm-ci` or `npm-install` for an authorized offline install inside the same test or build container. Online checks are rejected. Trusted-local commands lack OS confinement by this engine.
- Use `P packet RUN GROUP` for independent review. Return the fresh ticket, verdict (approve or reject) and note via `P review RUN GROUP --independent --stdin` only after real separate-context review.

## Deliver

- Run `P deliver RUN` with the relevant grants, for example `--grant execute,write` when the project may be tested in a restricted container and edited. It rechecks against live input, combines survivors and closes the run. Read delivered IDs and every candidate reason.
- Use `P close RUN` after an audit, a stop or a candidate-only run. Complete or cancel an outstanding draft first.
- Use `P report RUN --summary` for the overview, `P report RUN --markdown` for readable evidence, `P report RUN` for full JSON and `P show RUN GROUP` for one group. Inspect `P patch RUN GROUP` as a unified diff. Never apply it manually in this workflow.
- Check the scope and arguments before submitting. Verification obligations accumulate, so a later list cannot replace a failed check. Use `P recheck RUN GROUP` with optional additional checks, then `P apply RUN GROUP` with grants to validate and deliver that dependency closure. `P drop RUN GROUP` discards the named candidate only when authorized. Never discard a delivered change.
