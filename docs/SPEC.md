# Pit-stop 1.0 · Technical specification

[简体中文](SPEC.zh-CN.md) · [Protocol](../skills/pit-stop/references/engine.md) · [Trust boundaries](../SECURITY.md) · [Verification](VERIFICATION.md)

![Architecture](architecture.svg)

## Responsibilities

The host loads one trusted skill. It resolves intent, the project contract and scope, investigates evidence, generates edits, decides whether a fix is worthwhile, coordinates reviewers and explains results. It supplies real capabilities, permissions and spending observations.

The local engine is a short-lived Node.js 22+ command with no npm runtime dependencies. Git supplies indexing, ignore semantics, unified diffs and three-way merges. JSON records and private filesystem operations support restart without a daemon, database or model connection. A standalone copy of the skill operates read-only and can return proposals and candidate patches.

## Intent and coverage

A direct invocation or explicit repair selects repair. An audit, diagnosis or unclear instruction selects read-only. The host preserves stricter restrictions. The optional classifier recognizes English and Chinese phrasing. It is conservative around negations. Host interpretation can use an explicit mode, subject to the user's actual instruction.

The inventory spans eligible working files. Structural analysis assigns owners from manifests and common workspace conventions. Entry points, imports, local package relationships, test associations, caller counts, complexity, business risk and optional recent changes guide deeper review. Trusted history uses the last 30 commits and returns file counts. Source and dependency analysis are bounded heuristics. Human or agent inspection is recorded separately, tied to the observed file hash.

| Control | Default or limit |
| --- | --- |
| Eligible snapshot | 150,000 files, 384 MiB total, 4 MiB per file |
| Detailed scan | 2,048 files, 128 KiB per file, text budget of 8,388,608 JavaScript string units |
| Map output | 64 modules, 8 sample paths per category, 256 KiB structural budget |
| Independent investigation | At most four readers, reduced by CPU, available memory, module count and phase budget. At most two with unavailable cost |
| Check resources | Serial execution, 30 seconds by default, maximum 300 seconds and 1 MiB combined output per process |

Exclusions, representative paths and omitted-module counts stay visible. A path association with a test is only an investigation lead. The host owns actual delegation. A single coordinator performs edits and merges root causes. With no readers the coordinator works alone. A later host can declare its available contexts on resume. Independent review can run serially even when there is no capacity for parallel investigation.

## Working inputs

1. Canonicalize the project and exclusions. Refuse administrative roots and overlapping data directories. Start at the Git root and use `--scope` for a subtree. A nested repository is a separate target.
2. Use a private Git directory, a checked index copy, safe ignore rules and direct working-file reads. Include eligible tracked, unstaged and untracked content. Keep protected-path fingerprints for unavailable, deleted or excluded input. Check proposed additions against active ignore rules and excluded ancestors. Revisit observed file and directory revisions before accepting the snapshot.
3. Record the project identity and an ordered digest of index, paths, content and modes. Store the repair baseline in a private directory. An audit needs no persistent source tree.
4. Accept exact, unique replacements or compare the one active draft against the dependency-composed input. Require the exact changed paths for a draft. Refuse whole-file deletion, mode changes, ineligible additions and empty groups.
5. Save an independent unified diff and a digest for each group. Replay in private storage and verify resulting byte hashes. For changes on both sides, use the original preimage and a three-way merge. Uncertain ownership leaves a candidate.

A group identifies one confirmed finding and records its path and line, evidence hashes, impact, severity, benefit, reason, risk, prerequisites, patch identity, attempts, commands, check receipts, review and outcome. Distinct roots have separate groups. A prerequisite is bound to its patch digest. A replacement invalidates dependent work until it is reconciled.

## Acceptance

- Run before and after checks in separate disposable trees. Private scripts arrive through standard input and stay outside module resolution. Project suite discovery runs on the project's own files. Keep new published regression tests active on both sides.
- Require caller coverage or complete discovery. An unknown impact requires full discovery. A high-risk change additionally requires targeted checks and approval from an independent context. Risk escalation invalidates self-review. If high-risk or unknown-impact changes span several supported languages, run discovery for each affected Node.js, Python and Go family.
- For a bug, prefer an observed failing test that passes after repair. A recorded reason for missing reproduction requires both focused and full checks.
- For a refactor, require passing before and after behavior checks. For performance require comparable numeric measurements, three samples on each side, declared units and direction, and a better median in addition to behavior coverage.
- Preserve existing checks. A newly skipped check, deleted assertion or replaced verification script prevents delivery. The engine rejects a suite label on a standalone script before registering a repair attempt. Supplementary checks accumulate. Test counts, statement observations and semantic review complement each other.
- An unrelated red check needs a dedicated command, two matching baseline failures and the same failure after the fix. Transient path and framework timing fields can be normalized. Its failure remains visible and supplies no positive coverage.
- Record command arguments, scopes, backend, exit codes, durations, available test or assertion counts, hashes and measurements. Raw logs stay out of state. Output hashes support comparison and do not explain failures by themselves.
- Bind independent review to the proposed change, dependencies, current input, environment and verification facts. The ticket binds the benchmark workload, units, direction, sample counts and result. It references the reviewed samples by verification time. Repeat measurements must show improvement again. The packet excludes the author's reasoning. A host must actually provide a separate reviewer.

## Combination and publication

Evaluate the dependency closure for each group against fresh working bytes. Attempt all accepted groups together. If that combination fails, add groups to a passing set in dependency and priority order, then run a fresh combined check on the survivors. This bounded procedure favors earlier high-value repairs and does not search for a mathematically optimal subset.

Identical passing baseline tests can share a result within one invocation. A combined tree starts a separate result set. A distinct final check always runs on the current combination. Failure confirmation and performance measurements run independently. Applying a later candidate rechecks earlier delivered contracts.

Before publication, compare the current project with verification input. Reserve `.pit-stop-publishing` with an exclusive hard link, recheck the protected input and stage each approved file beside its destination. Check metadata and original retention support. Move the prior file to a private slot and link the replacement exclusively. Reinspect the combined bytes and index before recording the durable decision. File-by-file publication has a visible intermediate interval. See [recovery](../SECURITY.md) for platform and concurrency limitations.

## Persistence and limits

The data home defaults to the user home. An explicit absolute `--data-home` selects a different existing private location. All commands for a task must use the same location.

```text
.pit-stop/state/
  seal
  <project fingerprint>/
    locks/
    transaction.json          during publication or unresolved recovery
    originals/                retained original inodes
    run-<uuid>.json           authenticated run
    run-<uuid>/
      source/                 active repair only
      draft-<uuid>/           active editing only
      <group>-<digest>.patch
      <group>-<digest>.fixture
      <digest>.ancestor       pending merge input
      report.json
      report.md
```

Independent run IDs can coexist. A project lock serializes engine operations in one data home. The temporary publication marker also coordinates writers with separate data homes. Persist rollback receipts and references to retained files before retiring the journal. Resume rechecks current contents and permissions, invalidates stale inspection and review, and preserves costs and attempts. Closing removes working copies. A signed record must fit below 128 MiB. A larger record is refused before replacing the previous checkpoint. Retained originals, evidence and candidate inputs remain local. Uninstallation preserves run data.

Charge events have unique IDs. Known costs accumulate by phase across readers, groups, iterations and resumes. Review and rework count under repair. A phase reaching USD 20 stops further paid work and blocks delivery. A draft can still be captured locally. There is no aggregate dollar cutoff. Unreported costs remain unknown. Totals marked partial cover only observed events. The report labels token coverage independently.

The repair limit defaults to three attempts per root cause, configurable from one to ten. Two consecutive failed or rejected attempts stop that cause. Duplicate patches are refused. A known failed input is not executed again without changed evidence. A diagnostic command accepts up to 24 checks. A validation command has a 512-check allowance and a run allows 2,048 attempts. Debit each attempt before launch. On restart, remove its identified scratch directory and report the interruption. Optional ideas remain unimplemented.
