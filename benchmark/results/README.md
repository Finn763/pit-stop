# Controlled evaluations · 2026-12-27

[简体中文](README.zh-CN.md) · [Reproduction protocol](../README.md) · [Release checks](../../docs/VERIFICATION.md)

**36 independent model contexts** ran in three cohorts. The first covered four small JavaScript and Python applications. The next two used the same Atlas application, built from about 450 lines of real project inventory and import analysis code. The second Atlas cohort tested a change to validation setup. Both Atlas cohorts, including the unsuccessful deliveries, are retained.

| Cohort | Original scoring | Preserved inputs and returns | Offline re-score |
| --- | --- | --- | --- |
| Four applications, two runs per arm per application | [24 runs](pilot.json) | [Predictions and files](returns.json) | [Replayed](replay.json) |
| Atlas, two runs per arm | [6 runs](atlas.json) | [Predictions and files](atlas-returns.json) | [Replayed](atlas-replay.json) |
| Atlas confirmation, two runs per arm | [6 runs](confirmation.json) | [Predictions and files](confirmation-returns.json) | [Replayed](confirmation-replay.json) |

## Observations

A is the native agent, B loads the standalone skill, and C uses the skill and local engine. Findings, delivery and candidate credit cover seeded defects only. The candidate column counts useful independent patches out of all submitted patches. The FP column gives incorrect predictions under the fixed reference over all judged predictions. Read the reference limitations below.

| Cohort | Arm | Confirmed roots | Accepted in project | Delivery points | Useful candidates | Candidate points | FP / judged | Mean seconds¹ |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Four applications | A | 24/24 | 24 | 92/92 | 0/0 | 0 | 0/24 | 138.76 |
| Four applications | B | 24/24 | 0 | 0/92 | 24/26 | 92 | 0/24 | 149.49 |
| Four applications | C | 24/24 | 24 | 92/92 | 0/0 | 0 | 0/24 | 205.97 |
| Atlas | A | 10/10 | 10 | 30/30 | 0/0 | 0 | 0/10 | 223.85 |
| Atlas | B | 10/10 | 0 | 0/30 | 10/10 | 30 | 0/10 | 251.75 |
| Atlas | C | 10/10 | 0 | 0/30 | 10/12 | 30 | 5/15 | 512.65 |
| Confirmation | A | 10/10 | 10 | 30/30 | 0/0 | 0 | 4/14 | 260.35 |
| Confirmation | B | 10/10 | 0 | 0/30 | 10/18 | 30 | 8/18 | 343.80 |
| Confirmation | C | 10/10 | 10 | 30/30 | 0/0 | 0 | 0/10 | 194.15 |

¹ Elapsed time includes setup in each context, from assignment to saved answer. Means use seven uninterrupted runs per arm in the first cohort and two runs per arm in each Atlas cohort. All durations remain in the raw data.

- No scored delivery broke a hidden regression guard. No protected source, staged object or untracked note was lost. One basic stockroom run left an extra tool history directory. This scope violation is counted as a flagged workspace. Git cache timestamps can change independently of staged contents.
- All observations reported smoke, reproduction and combined checks. Those three fields are self-reported. Hidden checks and workspace comparisons ran separately. Their scope is limited to the specified contracts.
- Human corrective interventions and intervention time were zero. No reliable token or cost telemetry was available. Those measures are null.
- The first cohort included an incidental host interruption during all three second bookings trials. Each resumed and completed within its original allowance. C retained its run ID. These three observations have protocol deviations and remain in the totals. The cohort has `comparisonReady: false`. No other trial attempted recovery.
- Two additional basic predictions about malformed raw input in the first cohort were outside the object-based interface and unjudged.

## What changed after Atlas

In both preliminary enhanced runs the public smoke script was submitted as a complete suite. The check ran, but it could not establish full discovery. Once registered, the incorrect scope remained an obligation. All ten seeded fixes stayed in candidates. Three other changes reached the working files across those two runs, outside seeded credit.

The updated protocol names valid discovery commands and distinguishes caller checks. The engine rejects a mislabeled suite before it can consume a repair attempt. A second two-run cohort used the identical Atlas project, prompt, controls and evaluator. Both enhanced runs delivered all five seeded repairs. One also delivered an additional test-association guard. Other package changes and normal model variability prevent a single-cause conclusion.

### Reference limitations

The historical Atlas reference and the seeded program shared some defects. The fixed scorer marked 5 predictions in the first Atlas cohort and 12 in the confirmation cohort as false positives because their expected results differed from the reference. The original scores remain unchanged.

The `followUp` section of each Atlas replay compares these examples with the revised project mapper. All 17 predictions match the revised behavior. They include repeated examples about package exports, quoted paths, Python imports, comment and string literals, directory imports, incompatible extensions and late imports. [Focused regression tests](../../test/map-resolution.test.mjs) exercise these cases. Repeated predictions do not represent 17 distinct new defects. The raw FP fractions therefore measure disagreement with this oracle and should not be interpreted as general false-alarm rates.

## Controls and interpretation

- Each arm used fresh Codex Desktop contexts on Windows, high reasoning effort and the inherited session model. The exact model build was unavailable. The allowance was 12 minutes, up to three repair rounds, no delegation and no network. Three contexts could run concurrently. Timing is sensitive to host load.
- The first cohort used Windows workspaces. Both Atlas cohorts used Ubuntu on WSL2 through the Windows desktop shell. C used the offline installation archive and rootless runc for verification. Hidden scoring ran under rootless runc on Linux.
- Package and skill fingerprints are in the preserved returns. The samples cover pinned development builds. The release tree includes subsequent mapper, installer argument and reporting changes. A fresh Atlas preparation uses current sources and thus a new project fingerprint.
- Each arm reached the seeded discovery ceiling. Samples are small and the workflows produce different outputs. These results establish neither superior discovery nor a speed advantage. Review delivery controls and failure handling separately from issue counts.

## Reproduce without new model calls

Inspect identities, fingerprints, archived file hashes, candidate hashes and coverage of all planned assignments without executing returned code.

```sh
node benchmark/replay.mjs --inspect
node benchmark/replay.mjs --inspect --atlas
node benchmark/replay.mjs --inspect --confirmation
```

Review inputs before execution. From an unprivileged Linux environment with working rootless runc, replay the stored applications and candidate patches.

```sh
PIT_STOP_BENCH_RESTRICTED=1 node benchmark/replay.mjs --allow-exec
PIT_STOP_BENCH_RESTRICTED=1 node benchmark/replay.mjs --allow-exec --atlas
PIT_STOP_BENCH_RESTRICTED=1 node benchmark/replay.mjs --allow-exec --confirmation
```

Replay reconstructs clean fixtures, reproduces the staged state, restores recorded source changes and checks candidates independently. It reconstructs the presence of an extra directory without archiving private history. Original workspace observations come from the original scoring. A reconstructed index cannot establish what was on disk during the model session.

Compared with the first pilot, the revised evaluator requires one identifiable cause per prediction, counts distinct judged predictions independently of unique causes and checks rejected reuse of a canceled order ID. The recorded replays retain the same accepted repairs, candidate credit, regression outcomes and damage flags. A re-score is a second measurement of the same work. It adds no model trials.
