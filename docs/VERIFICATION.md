# Release checks

[简体中文](VERIFICATION.zh-CN.md) · [Host matrix](INSTALL.md) · [Security](../SECURITY.md) · [Benchmark](../benchmark/README.md)

Run these commands in a trusted local checkout. Repository verification uses Node.js 22+, Git and Python 3.11+. Go and the Linux restricted runner have separate capability tests.

```sh
npm run check
npm test
npm run smoke:package
npm run build
node benchmark/replay.mjs --inspect
node benchmark/replay.mjs --inspect --atlas
node benchmark/replay.mjs --inspect --confirmation
```

On unprivileged Linux with a working rootless runc installation, require the execution backend and replay the pilot offline. [Atlas replay commands](../benchmark/results/README.md#reproduce-without-new-model-calls) cover the other cohorts.

```sh
PIT_STOP_REQUIRE_RESTRICTED=1 npm test
PIT_STOP_REQUIRE_RESTRICTED=1 npm run smoke:package
PIT_STOP_BENCH_RESTRICTED=1 node benchmark/replay.mjs --allow-exec
```

Use `PIT_STOP_TEST_OTHER_TMP` for a writable test directory on a second local volume. The test creates a disposable subdirectory. A skipped platform probe earns no capability claim.

Pushes and pull requests test Node.js 22, 24 and 26 on Windows, Ubuntu and Intel macOS. To run the same macOS checks on Apple silicon, select `macos_arm64` when starting the `ci` workflow manually. The [installation matrix](INSTALL.md) lists the agent integrations tested separately.

## Required scenarios

Each row identifies a behavior exercised in the local suite. File names refer to [test/](../test/). The tests use disposable homes and repositories. These are behavioral checks of the engine. A scripted review vote checks the gate, while only an actual host can supply independent judgment.

| # | Scenario | Observed behavior | Test file |
| ---: | --- | --- | --- |
| 1 | Clean Git checkout | Local clone with an existing HEAD remained clean, including index bytes | cli |
| 2 | Dirty files | Actual working bytes formed the baseline and unrelated edits survived | flow, workspace |
| 3 | Staged and untracked input | Staged contents and untracked notes survived. Missing, ignored and nested repository paths remained protected | flow, lifecycle, workspace, project-boundaries |
| 4 | One file, independent changes | Three-way replay kept user edits in the same file | patch, flow |
| 5 | Continued editing | Fresh input invalidated stale evidence. An unrelated change merged and was rechecked. A publication spanning an inventory read could not produce a mixed baseline | lifecycle, continuity, publication-contract |
| 6 | Overlap | Conflicting edits remained candidates and the user version survived | patch, flow |
| 7 | Existing failure | Repeated unrelated failures stayed visible beside passing coverage | acceptance, runner-evidence |
| 8 | Regression | A lost assertion, weaker historical coverage or a new failure blocked delivery. A measured slowdown left a candidate beside a valid refactor | lifecycle, acceptance-regression, unittest-coverage, measured-performance |
| 9 | Combination conflict | Individually passing groups conflicted. A survivor passed again. Applying the other group rechecked prior contracts | combination, lifecycle |
| 10 | Partial success | Thirty findings yielded fifteen groups, ten delivered changes and five independent candidates | scenarios |
| 11 | Incomplete suite | Focused coverage alone could not satisfy high risk or certify both sides of a cross-language repair | acceptance, combination, mixed-suite |
| 12 | Untrusted execution | Missing authority prevented launch. Restricted tools were exercised separately on Linux | runner, runner-evidence |
| 13 | Missing isolation | Disabled workspace protection returned basic mode. Missing restricted execution blocked the action | cli, runner |
| 14 | No subagents | Zero reader assignments and no high-risk self-approval. A capable context could review the preserved candidate on resume | map, combination, host-transfer |
| 15 | Lost context | A fresh CLI process continued by run ID with persisted attempts, scope and charges | cli, policy, flow |
| 16 | Process crash | Fresh processes recovered an interrupted check and a second termination during recovery. The rollback receipt survived journal retirement | transaction, transaction-edges, recovery-cli, check-continuity, publication-contract |
| 17 | Write failure | Partial files, failed journal writes and conflicting editor saves preserved attributable work or retained manual evidence | transaction, transaction-edges, metadata |
| 18 | Repetition | Duplicate proposals were rejected. Concurrent runs could not both claim one fix | scenarios, policy, evidence |
| 19 | Phase limit | Cumulative repair, review and rework stopped at USD 20. An active draft could still be saved locally | lifecycle, policy, flow |
| 20 | Missing costs | Unknown or partial spend limited readers. Missing spend remained distinct from zero and token coverage had its own status | decisions, policy, check-continuity |
| 21 | No actionable work | An empty finding list closed without patches or forced ideas | cli, flow |
| 22 | Read-only | Isolated checks and reporting left project files unchanged | flow, cli |
| 23 | Privacy | Synthetic canaries, private paths and credential-like files were excluded from outputs | privacy, cli, adapters |
| 24 | Installation and fallback | Standalone locator, managed upgrade, packaged repair, uninstall and fallback were exercised | install, cli, scripts/smoke-package.mjs |
| 25 | Engine missing, damaged or incompatible | Missing files, changed inventory, incorrect identity and handshake mismatch prevented enhanced discovery | install |

The Windows archive was also installed on Linux. Its installed launchers accepted a harmless guard input and blocked a simulated push. A restricted repair preserved the staged index, user comment and untracked note. On Windows a separate test used different local drives for the profile and project, a private data home on the project drive, a non-ASCII project path and a candidate reopened after execution was initially withheld.

## Large workspace

Run `node scripts/smoke-monorepo.mjs` for an optional on-disk scale check. It creates 120 JavaScript and Python packages with 12,001 eligible files, staged inputs, an unstaged change and ignored content. It checks the scan budget, omitted modules and investigation ledger across separate CLI calls. An independent digest compares all file bytes, modes and modification times, including the index. The two registered paths exercise coverage accounting. No model inspection is inferred from registration.

## Separate review observations

A Windows run installed the package in a temporary home. Its authorization check required matching tenant and owner. Four targeted cases and five discovered cases failed on the incorrect behavior and passed after the change. A separate model context reviewed the contract, related code, diff and evidence. Publication followed approval and another joint check. A separate rejected proposal remained a candidate.

An Ubuntu WSL2 run used the offline package and rootless runc. An inclusive quantity threshold required public-interface review. With zero reviewers the repair stayed pending. The same run resumed with an independent reviewer. Six targeted cases and eight discovered cases passed after the fix. The combined check passed before delivery and the index was unchanged. These observations exercise review handling and the evidence handoff. The engine relies on the host for actual context separation.

## Interpreting evidence

- A passing test of the launcher is evidence about its exit behavior. Host-enforced interception requires a separate host test.
- The regression matrix includes a fresh-process restart and a controlled host interruption in the [pilot](../benchmark/results/README.md). It does not certify every vendor's context compression behavior.
- Tests that interrupt a process make no claim about loss of power, physical disk failure or unsupported remote storage.
- `npm run build` checks npm packing. The package smoke command installs the archive and runs the actual local workflow in a private home. Neither publishes anything.
- Compare the full report and candidate patches with the actual project before any manual commit.

## 中文说明

以上 25 类场景均对应临时仓库中的实际行为检查。请结合测试进程的退出码、失败项和跳过项阅读。安装测试覆盖发现、兼容性、降级和离线交付。跨进程续跑用于验证上下文丢失后的恢复，不能代替所有宿主的原生压缩测试。强制退出用例不代表物理断电保证。具体平台和宿主能力见[中文矩阵](INSTALL.zh-CN.md)。
