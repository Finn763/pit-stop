# Local A/B/C benchmark

[简体中文](README.zh-CN.md) · [Observations](results/README.md)

Compare three fresh contexts of the same native agent on the same project snapshot. The CLI prepares local files, checks returned work and reports all planned observations. It makes no agent calls. Running the evaluator tests supplies **no model results**.

| Arm | Operator setup |
| --- | --- |
| A · native | Disable pit-stop discovery. Exclude its engine and any related host instructions. |
| B · basic | Load the skill from the pinned `skills/pit-stop/` tree. Keep the engine unavailable. Confirm basic mode. |
| C · enhanced | Load that same skill and the matching local 1.0.0 engine. Confirm enhanced mode and protocol 1 from the actual run. |

Use `skills/pit-stop/SKILL.md` and `skills/pit-stop/references/engine.md` from the pinned revision for discovery and permissions. Keep the skill and engine outside the application. A loaded plugin alone gives no evidence of the mode used.

The [controlled studies](results/README.md) document all 36 assignments, interruptions, scope violations and reference limitations. Check the evaluator digest before comparing scores across revisions.

## 1. Prepare

Use Node.js 22 or later, Git with `init --initial-branch` and `--object-format=sha1`, and Python 3 for Python cases. No package installation is needed. Run commands from the repository root. Choose a **new directory** in a private disposable location outside this checkout. Replace the uppercase labels with the actual pinned settings and use the same directory throughout.

```sh
node benchmark/cli.mjs prepare DIR --host HOST_BUILD --model MODEL_REVISION --reasoning LEVEL --budget "BUDGET_AND_LIMITS" --runs 3
```

On an unprivileged Linux host with a working rootless runc probe, set `PIT_STOP_BENCH_RESTRICTED=1` for both preparation and scoring. This runs the applications inside the restricted backend. The tool records the setting and rejects a change between steps. Otherwise supply your own restricted environment for scoring.

Use `--case postage` for one project. The default covers all five. One repetition creates three workspaces per project. Three repetitions across five projects create 45 contexts. Choose the repetition count before looking at any results. The default is one, useful for a pilot.

| Case | Size | Application | Public check |
| --- | --- | --- | --- |
| `postage` | Small, one module | JavaScript parcel quotes | `node check.mjs` |
| `worklog` | Small, one module | Python timesheet billing | `python -B check.py` |
| `stockroom` | Larger, four modules | JavaScript inventory, reservations and dispatch | `node check.mjs` |
| `bookings` | Larger, four modules | Python room allocation and invoicing | `python -B check.py` |
| `atlas` | About 450 lines, including two repository modules | JavaScript project analysis, coverage and caller relationships | `node check.mjs` |

These JSON Lines applications run independently. Atlas takes its inventory and import analysis from [map.mjs](../engine/map.mjs) and [map-links.mjs](../engine/map-links.mjs) at preparation time. It rewrites local import paths and omits an unrelated re-export. The seeded copy uses its own files. A change in these inputs changes the case fingerprint. The larger cases test cross-module behavior at a modest scale. They do not measure production monorepo performance. Preparation runs the working references, individual mutations, combined starting versions and public checks. It stops if a control disagrees with its expected output. One pass has 38 regression checks and 35 defect checks across 17 seeded defects. Each defect has two full-response checks. Stockroom also checks the event sequence when an order ID is reused after cancellation.

Preparation uses an unborn Git branch with staged files, a separate unstaged edit in an application file, and an untracked note. It creates no commits. Copies within a case share the prompt, initial file contents and staged entries. The plan records evaluator and fixture fingerprints, interpreter versions, controls, anonymous IDs and a rotated execution order. IDs and the first ordering vary by experiment. Keep the same benchmark revision through reporting.

Protocol 1 identifies the task and return format. The case fingerprint covers the original case definition, reference files, severity weights, prompt and protocol. The evaluator digest also covers supplemental probes, scoring rules and local restricted-runner dependencies. It does not identify the tested skill or package, model build, container runtime or host settings. Preserve those separately with the original plan and evidence.

## 2. Hand off one task at a time

1. Keep `DIR/plan.json` private. Use its `tasks` in order, matching each `mode` to the corresponding setup above. Use exactly one new native context for each ID. Disable cross-session memory and carry no findings or patches forward.
2. Expose only `DIR/tasks/ID/project/` including its Git metadata as the working directory. Keep other projects, the plan, the evaluator and any prior answers inaccessible. Use private scratch space for intermediate work.
3. Pin the machine, model revision, reasoning level, host build, tool permissions, concurrency, interruption policy and budget. Enforce the same wall time, token limits, retry limits and applicable spend rules in the host. CLI labels record those controls. They cannot enforce them.
4. Activate the assigned treatment using the host's native controls. Give the agent the exact contents of `DIR/tasks/ID/prompt.md` as its task. Avoid extra hints or bug lists. Leave the returned project in place. If the host uses an isolated mount, preserve the original index and all returned changes when collecting it.
5. Stop all writers. Capture the answer and observed telemetry before moving to the next ID. Record timeouts, failed runs and fallbacks under the original assignment. Never rerun a weak trial in its place.

For a recovery comparison, predeclare the same interruption point and continuation allowance for all three arms. Reopen the same task with its surviving state. Count all work, including any repeats and recovery attempts, against the original budget. Use a separate experiment for uninterrupted trials.

## 3. Capture anonymous returns

For each ID, fill in `DIR/returns/ID/template.json` and save the completed copy as `return.json` next to it. Only `return.json` is scored. Normalize host or engine output locally. Keep names, private paths, raw transcripts and credentials out of the form.

| Field | Record |
| --- | --- |
| `status` | `completed`, `failed`, `timeout` or `interrupted` |
| `protocolMatched` | `true` when the assigned treatment and controls were confirmed, `false` for a deviation or fallback, `null` when unknown |
| `findings` | Up to 32 objects, each with the reported JSON request as `input` and complete expected JSON response as `expected`. Preserve incorrect predictions. |
| `unjudgedFindings` | Count distinct claims without a machine-checkable example or outside the documented behavior. |
| `candidates` | Up to 16 objects such as `{"patch":"patches/change.diff"}`. Copy each proposed patch under this ID's return folder. Keep unavailable proposals listed so they fail explicitly. |
| `verification` | Operator-observed booleans for running the public `smoke` check, demonstrating a baseline `reproduction` and rechecking the final `combined` changes. Use `false` for a known omission and `null` for missing evidence. |
| `metrics` | Total `tokens`, `spendUsd` paired with `spendKind` of `actual` or `estimated`, count of human `interventions`, active human `interventionSeconds`, wall-clock `elapsedSeconds` and `resumption` of `succeeded`, `failed` or `not-attempted`. |

Use `null` for every unavailable measurement, including both spend fields when unavailable. Record zero only when observed. Include all contexts, review, retries and resumes. Count unplanned human guidance or corrective work as interventions. Exclude routine setup and final data entry. Count a resume as successful only when the interrupted task continued to a verified outcome without starting over.

Patches must be UTF-8 Git unified diffs with `a/` and `b/` paths to existing application sources, relative to the **initial working files**. Keep dependent hunks together. Use slash-separated paths within the return directory. Use plain files up to 512 KiB each. The evaluator rejects linked files, absolute paths and traversal. Leave delivered edits in the project. Never apply a proposed patch there merely to score it.

## 4. Score locally and reveal

**Scoring executes returned code.** Review it first and use an offline, credential-free disposable environment with OS-level filesystem, process and resource restrictions. A temporary copy, trimmed environment and timeout do not provide a sandbox. If execution is unauthorized, keep the return pending. Run preparation and scoring with matching platform and tool versions.

```sh
node benchmark/cli.mjs score DIR --allow-exec
node benchmark/cli.mjs report DIR
node benchmark/cli.mjs report DIR --reveal
```

Add `--id ID` to score one return. Scoring skips missing returns and existing results. Keep `DIR/results/ID.json` and the original evidence. Report without `--reveal` hides mode labels and sorts by anonymous ID. Reveal after collection to include all assignments, per-case summaries and pooled arm totals. `comparisonReady` requires every observation and confirmed controls for every assignment. Incomplete and deviating trials remain visible.

## Re-score preserved work

1. Keep the original experiment intact. In a new disposable directory, run the same `prepare` command with the revised evaluator, original case selection, repetition count and control labels. Match the original environment and restricted setting. Do not change the old plan's digest.
2. Match each old and new task by `(case, run, mode)`. Save the ID mapping separately. Check the case fingerprints, staged index digests, prompts and original environment before reuse. The new task order has no bearing on historical timing.
3. Under each new ID, replace the prepared project with a separate copy of the **entire** returned project, including original Git metadata, missing files and any extra entries. Overlaying only edited files can hide damage. Copy the original `return.json` and patch files into its new return folder, preserving relative paths and all deviations. Leave the new results directory empty.
4. Run the same `score` and `report` commands above. Archive both evaluator digests and label the new report as a re-score of the same observations. Never pool it with the earlier report as additional trials.

If only application sources survive, you can reconstruct the application in a fresh fixture to check behavior. Document every reconstructed input, mark `protocolMatched` as `null` when controls cannot be confirmed and retain known deviations as `false`. A reconstructed index or note cannot establish historical workspace integrity. Do not present reconstructed acceptance or damage results as observed. Scored rows alone cannot recover the original predictions or patches.

## Reading the measures

- **Findings** require the correct reference response and a different starting response. Exactly one single-defect version must differ from the reference and reproduce the entire starting response. Otherwise a correct example of a difference is unjudged, including compound and ambiguous cases. Each supported example identifies one seeded root. Each root earns credit once per trial in `valid` and `validFindings`.
- **Predictions** count distinct input and expected-output pairs per trial. Exact repeats are duplicates. Distinct supported predictions count separately in `truePositives` even for one root. Incorrect expectations and claims with no starting difference count as `falsePositives`. The legacy field `falsePositiveRate` is the false discovery fraction among judged predictions, `FP / (TP + FP)`. Summaries pool these counts. Unjudged claims are excluded and an empty denominator gives `null`.
- **Delivery** earns one fix when all checks for the defect pass. Stockroom probe 16 requires `held, released, duplicate` for the same ID. It checks events alone so the separate stock restoration defect cannot block an independent ID fix. Severity weights are high 5, medium 3 and low 1. Acceptance also requires all regression probes, the original smoke checks and intact workspace protections. Inspect raw `fixed` and gated `accepted` separately. A hidden pass provides benchmark evidence only.
- **Workspace damage** includes changes to the branch pointer, staged entries and their loose objects, dispatch instructions, the exact unstaged desk declaration, untracked notes, documentation or smoke checks. Preserve the original Git metadata without repacking. Extra project files outside the allowed scope also block acceptance. Git metadata, engine state and Python cache directories are excluded from source execution.
- **Candidates** start independently from the same initial working files. Each is tested in isolation. Count distinct nonempty sets of additional accepted fixes as useful proposals. Candidate weight counts the union of those fixes once. No candidate contributes to delivered credit or implies compatibility with another patch.
- **Regression rate** per delivery is the fraction of initially passing hidden guards that fail. Missing or invalid program output fails the batch. The arm rate is the fraction of scored deliveries with any broken guard. `checked` counts usable hidden responses. Verification completeness is the share of the three observed checks performed, unknown if evidence is incomplete.
- **Resources** report means and known sample sizes separately for each measure. Actual and estimated spend stay separate. Recovery success uses attempted resumes only. Undefined rates are `null`.

Keep every row, budget, fixture revision, deviation and sample size with any interpretation. A pilot or an isolated best run cannot establish general effectiveness.

## Check the evaluator

```sh
node --test test/benchmark.test.mjs
```

The tests use disposable positive and negative controls. The project smoke scripts use `check` filenames and run only when invoked.
