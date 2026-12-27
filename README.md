<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.png">
    <img src="assets/logo.png" width="176" alt="Pit-stop">
  </picture>
</p>

<h1 align="center">pit-stop</h1>

<p align="center"><strong>English</strong> · <a href="README.zh-CN.md">简体中文</a></p>

Pit-stop is a skill for coding agents. It can audit a project, explain reproducible bugs and propose patches. Add the local engine to test fixes in isolation and apply verified changes while preserving your staged work.

[![How pit-stop handles read-only audits, verified repairs and pending patches](docs/architecture.svg)](https://finn763.github.io/pit-stop/architecture.html)

<p align="center"><a href="https://finn763.github.io/pit-stop/architecture.html">Explore the interactive diagram →</a></p>

## Choose your setup

### Basic mode · Read-only audits and patch suggestions

[Download the standalone skill](https://github.com/Finn763/pit-stop/releases/download/v1.0.0/pit-stop-1.0.0-skill.zip). Unzip it and copy the entire `pit-stop` folder into your agent’s skills directory. You can also copy [skills/pit-stop](skills/pit-stop/) from this repository.

Reload your agent’s skills and try this request.

> Use pit-stop to audit this project. Show me the three most important findings and how to reproduce them. Leave all files unchanged.

The standalone skill needs no Node.js or Git. If you ask for a fix, it can give you a patch to review and apply yourself.

### Enhanced mode · Verified repairs

[Download the offline package](https://github.com/Finn763/pit-stop/releases/download/v1.0.0/finn763-pit-stop-1.0.0.tgz). It includes the skill and the local engine. With Node.js 22 or later, npm and Git installed, open Bash or PowerShell in the trusted folder containing the `.tgz` file and run the following command.

```sh
npm exec --offline --yes --ignore-scripts --package="$PWD/finn763-pit-stop-1.0.0.tgz" -- pit-stop install
```

Reload your agent’s skills. Open the project at its Git root and specify what the agent can change.

> Use pit-stop to fix reproducible issues in this project. Keep my existing changes and leave the billing directory alone.

The engine starts on demand. Your agent supplies the model, so you need no separate account or background service.

**For a read-only check, ask for an audit.** Invoking Pit-stop directly selects repair mode. An explicit read-only instruction always takes priority.

[Installation and agent compatibility](docs/INSTALL.md) · [Release notes and checksums](docs/release-notes/v1.0.0.md)

<details>
<summary>Install from source, check your setup or uninstall</summary>

From a trusted source checkout, you can install with Node.js 22 or later and Git.

```sh
node bin/pit-stop.mjs install
```

The default locations are `~/.agents/skills/pit-stop` for the skill and `~/.pit-stop/engine` for the engine. The installer preserves unmanaged copies. Choose an unused skill directory if the default is occupied.

| Command from the checkout | Purpose |
| --- | --- |
| `node bin/pit-stop.mjs doctor` | Check the runtime and available execution tools |
| `node bin/pit-stop.mjs update` | Update a managed installation |
| `node bin/pit-stop.mjs uninstall` | Remove the installation and keep run data |

If your home and project are on different drives, choose a private directory on the project drive outside the project. Use the same `--data-home` for every command in the run.

</details>

## What happens to my work?

The report separates **applied fixes** from **candidate patches**. You can ask the agent to recheck, apply or discard each candidate.

1. The engine records your current files and Git index, including staged deletions and eligible untracked files.
2. It checks each proposed fix on a disposable copy. The report records the scope, exit code and available test or assertion counts.
3. It tests the combined changes against the current project. If the combination fails, it tries smaller groups in priority and dependency order.
4. It applies verified changes and leaves conflicts or unverified fixes pending. High-risk changes need independent review.

Pit-stop does not commit, push or publish your work. A write journal supports [recovery after an interruption](SECURITY.md#publication-and-recovery).

**Before running project code**, check the [security requirements](SECURITY.md). Execution, editing, builds, installation and network access need separate permission. Untrusted code needs a restricted runner. The bundled runner requires Linux with rootless runc. Your agent controls actions it takes outside the engine.

[Walk through a repair](examples/before-after.md) · [Technical specification](docs/SPEC.md)

<details>
<summary>Inspect a report or resume a run from the command line</summary>

Keep the run ID and the same private data directory. From the trusted checkout, replace `PROJECT`, `RUN` and `GROUP` with the project path, run ID and change group ID.

```sh
node bin/pit-stop.mjs list --project PROJECT
node bin/pit-stop.mjs resume RUN --project PROJECT
node bin/pit-stop.mjs report RUN --project PROJECT --summary
node bin/pit-stop.mjs report RUN --project PROJECT --markdown
node bin/pit-stop.mjs show RUN GROUP --project PROJECT
node bin/pit-stop.mjs patch RUN GROUP --project PROJECT
```

A saved report grants no permission to execute code or write files. If the number of independent agent contexts changes, use `resume RUN --agents N`. See the [engine protocol](skills/pit-stop/references/engine.md) for details.

</details>

## Development

Use Node.js 22 or later, Git and Python 3.11 or later for repository checks. The engine has no third-party npm runtime dependencies.

```sh
npm run check
npm test
npm run smoke:package
npm run build
```

[Verification](docs/VERIFICATION.md) · [Benchmark design](benchmark/README.md) · [Results](benchmark/results/README.md) · [Changelog](CHANGELOG.md) · [Contributing](AGENTS.md) · [MIT license](LICENSE)
