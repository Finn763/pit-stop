<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.png">
    <img src="assets/logo.png" width="176" alt="Pit-stop">
  </picture>
</p>

# Pit-stop 1.0

English · [简体中文](README.zh-CN.md) · [Installation](docs/INSTALL.md) · [Security](SECURITY.md)

Ask your coding agent to check a project or repair it. Pit-stop separates **changes delivered to your working files** from **candidate patches you can inspect later**. Existing staged work stays in the index. There is no automatic commit, push or publication.

> Use pit-stop to fix reproducible issues in this project. Leave the billing directory alone.

For a read-only investigation, ask “Use pit-stop to audit this project.” A direct pit-stop invocation or an explicit repair request selects repair. A read-only restriction wins. The host supplies the model, project understanding and code changes. The local engine starts on demand and needs no separate model account or daemon.

## Get started

From a trusted copy of this release, use Node.js 22+ and Git.

```sh
node bin/pit-stop.mjs install
```

This installs the shared engine under `~/.pit-stop/engine` and the skill under `~/.agents/skills/pit-stop`. It leaves existing unmanaged copies alone. Restart or refresh your host's skill list. For another skill directory, see the [host setup and evidence matrix](docs/INSTALL.md).

The [v1.0.0 downloads](https://github.com/Finn763/pit-stop/releases/tag/v1.0.0) include the standalone skill, an offline installation package, the source tree and SHA-256 checksums.

**Basic mode** works by copying [skills/pit-stop](skills/pit-stop/) into your host's skill directory. No engine is needed. It supports diagnosis, prioritized findings, repair proposals and separate unified diffs. The project stays untouched.

For a Git project, target its root and ask the agent to limit repair to the requested paths. When the project and home are on different drives, choose a private data directory on the project drive outside the target before starting. Pass it as `--data-home` throughout the task.

**Enhanced mode** verifies the installed engine before using it. It creates a private snapshot, validates each group, requires independent review for high-risk work, rechecks the combined result and writes eligible changes together. Missing execution permission, protection, review or evidence leaves the affected group pending. New exclusions take effect on resume.

| From the trusted distribution | Purpose |
| --- | --- |
| `node bin/pit-stop.mjs doctor` | Inspect runtime and restricted tool availability |
| `node bin/pit-stop.mjs update` | Update a managed installation from this distribution |
| `node bin/pit-stop.mjs uninstall` | Remove managed code and keep run data |
| `npm run smoke:package` | Pack, install offline, repair a disposable project and verify cleanup |

The engine CLI is a protocol for agents. Running `start` alone inventories a project. The host proposes changes. See the [working example](examples/before-after.md) and [protocol](skills/pit-stop/references/engine.md).

## What happens to my work?

![Host, local execution engine, verified delivery and candidate patches](docs/architecture.svg)

[Explore the diagram](docs/architecture.html) · [Technical specification](docs/SPEC.md)

- The baseline includes eligible working bytes, tracked and untracked inputs and an index fingerprint. Staged deletions remain protected.
- Edits happen in an isolated draft or as exact replacements. Tests use disposable copies. Unrelated edits in a shared file can merge. Unresolved conflicts stay pending.
- A verification receipt records real exit codes, assertion or test counts where available, scope, timings and output digests. A targeted pass has a limited claim.
- The final combination is tested on current input. If it fails, the engine tests smaller combinations in priority and dependency order. Later candidate applications must also preserve earlier deliveries.
- The write journal supports recovery after a process interruption. A retained original can preserve a late write through an already open handle. Ambiguous ownership requires manual reconciliation.

**A source copy alone cannot restrict a host agent or contain arbitrary code.** Execution, editing, installation, builds and network capability require separate authority. Unknown code needs a working restricted runner. The included backend targets unprivileged Linux with rootless runc. On other systems, a trusted local check needs explicit authority and the host's own protection. See [the trust model](SECURITY.md) before enabling it.

## Inspect or continue a run

From a trusted directory, replace `PROJECT`, `RUN` and `GROUP` with the target, run ID and group ID. Keep the same data home. The host can operate these commands for you.

```sh
node bin/pit-stop.mjs list --project PROJECT
node bin/pit-stop.mjs resume RUN --project PROJECT
node bin/pit-stop.mjs report RUN --project PROJECT --summary
node bin/pit-stop.mjs report RUN --project PROJECT --markdown
node bin/pit-stop.mjs show RUN GROUP --project PROJECT
node bin/pit-stop.mjs patch RUN GROUP --project PROJECT
```

Ask the agent to recheck, apply or discard an individual candidate. Applying runs the acceptance gates again. No command inherits write or execution authority from a saved report. Keep the run ID after a context reset. If the host's capabilities change, use `resume RUN --agents N` with the current number of available independent contexts. For interrupted writes, follow [recovery](SECURITY.md#publication-and-recovery).

## Evidence and development

- [Test scenarios and release checks](docs/VERIFICATION.md)
- [Reproducible three-arm benchmark](benchmark/README.md) and [controlled results](benchmark/results/README.md)
- [Changes](CHANGELOG.md) · [Contribution rules](AGENTS.md) · [MIT license](LICENSE)

Use Node.js 22+, Git and Python 3.11+ for repository checks. The package has no npm runtime dependencies.

```sh
npm run check
npm test
npm run smoke:package
npm run build
```
