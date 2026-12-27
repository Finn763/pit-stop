# Install and remove Pit-stop

[简体中文](INSTALL.zh-CN.md) · [Protocol 1](../skills/pit-stop/references/engine.md) · [Security](../SECURITY.md)

Use a trusted distribution directory. Keep the installation and private data outside the project being improved. A host, its CLI, an extension and the engine each have different capabilities.

## Enhanced installation

Node.js 22+ and Git on a trusted executable search path are required. No project dependency installation is needed. From the trusted checkout run one command.

```sh
node bin/pit-stop.mjs install
```

Alternatively, from the directory containing the prepared npm archive, use an offline package invocation.

```sh
npm exec --offline --yes --ignore-scripts --package="$PWD/finn763-pit-stop-1.0.0.tgz" -- pit-stop install
```

Use Bash or PowerShell. The absolute archive path avoids resolving the file against a parent npm package. Run from a trusted directory.

This installs the engine, optional guard and a managed skill. It returns absolute locations and a proposed Claude hook entry. It does not write shell profiles, host settings or project files.

| Location | Contents |
| --- | --- |
| `~/.agents/skills/pit-stop/` | Managed skill, references, templates and locator |
| `~/.pit-stop/engine/` | Private engine, guard and executable entry |
| `~/.pit-stop/install.json` | Installed versions, paths and file inventory |
| `~/.pit-stop/state/` | Local task data, independent of installation |

Use `--skills-dir ABSOLUTE_DIRECTORY` to change the skill parent. Supply the same value for update and uninstall. Installation commands reject project flags, including `--data-home`. A managed installation has one skill location. Other trusted copies and plugin bundles can use the same engine. When installing alongside an older or manually copied skill, choose a free location. Avoid loading duplicate copies in a host.

Refresh the host. Check the returned engine and locator from a trusted directory. These commands work in Bash and PowerShell with the default locations.

```sh
node "$HOME/.pit-stop/engine/bin/pit-stop.mjs" doctor
node "$HOME/.agents/skills/pit-stop/scripts/locate.mjs" PROJECT
```

The locator checks the managed runtime and its protocol. A managed skill checks its own inventory too. Startup checks the actual project. A missing or incompatible engine allows basic use. If a check or publication lacks authority, keep the affected patches pending. Do not run a substitute executable from the target.

## Basic installation

Copy the entire [skill directory](../skills/pit-stop/) to a free slot named `pit-stop` in a trusted user-level skills directory. Keep the references, templates and scripts together. Restart or reload the host. The skill can produce a read-only diagnosis and independent patch proposals without Node or Git.

The command `npx skills add Finn763/pit-stop` follows the remote source. To install exactly v1.0.0, download the [standalone skill](https://github.com/Finn763/pit-stop/releases/download/v1.0.0/pit-stop-1.0.0-skill.zip). Use your skills manager for updates, or preserve any local edits before replacing a manual copy.

## Host setup and evidence

All rows share the same skill and protocol. **Load** means the indicated registration step ran. **Model run** means the skill and engine were actually used by a host context. No other entry inherits that evidence. Blank combinations remain unverified.

| Host | Local entry | Windows | Ubuntu on WSL2 | macOS |
| --- | --- | --- | --- | --- |
| Claude Code | `claude plugin marketplace add PATH`, then `claude plugin install pit-stop@pit-stop` | 2.1.358 validated, installed, enabled, skill listed | Unverified | Unverified |
| Codex | `codex plugin marketplace add PATH`, then `codex plugin add pit-stop@pit-stop`. A trusted skill copy also works | CLI 0.180.0 installed and enabled. Desktop model runs with explicit skill loading | Desktop on Windows drove a Linux workspace through a local shell, explicit skill and rootless runner. Native CLI unverified | Unverified |
| Cursor | [.cursor-plugin](../.cursor-plugin/plugin.json) or [routing rule](../.cursor/rules/pit-stop.mdc) plus skill | Structural only | Unverified | Unverified |
| Gemini CLI | `gemini extensions install PATH` with the [manifest](../gemini-extension.json) and [command](../commands/pit-stop.toml) | Unverified | 0.74.1 installed, enabled, skill listed | Unverified |
| Pi | Local Pi package with [extension](../.pi/extensions/pit-stop.ts) and skills | 1.12.0 extension and skill discovered via RPC | Unverified | Unverified |
| OpenCode | Copy the [command](../.opencode/command/pit-stop.md) and the full skill into a trusted OpenCode configuration | 2.6.7 ACP command listed | Unverified | Unverified |
| Hermes | Place [plugin.yaml](../.hermes-plugin/plugin.yaml), [the registration module](../.hermes-plugin/__init__.py) and `skills/` together in one plugin directory | Installed Python runtime Plugin Doctor passed for the flattened bundle | Unverified | Unverified |
| Devin | [Manifest](../.devin-plugin/plugin.json) and `devin plugins install --local PATH` | Unverified | 3000.18.13 required login before install | Unverified |
| Kimi | [.kimi-plugin](../.kimi-plugin/plugin.json) or a skill copy. CLI can select `--skills-dir PATH` | Unverified | 2.11.0 ACP initialized, session required authentication | Unverified |
| Windsurf | [Routing rule](../.windsurf/rules/pit-stop.md) plus the full skill | Structural only | Unverified | Unverified |
| Generic Skill / CLI | Copy the skill, or install from this package | Install, discovery, delivery and recovery tested | Install, discovery, local and restricted delivery, and recovery tested | CI configured, unverified |

Start from the Git root and pass `--scope` for a subdirectory. A standalone folder outside any repository also works when Git is installed. Preserve the run ID and the chosen data home when moving between local contexts.

The host matrix describes specific checks. It makes no claim that a marketplace automatically selects the intended skill, that every assistant can spawn independent reviewers or that every operating system has a restricted runner.

## Platform requirements

- Use a local filesystem with hard links for publication. Existing-file replacement retains the previous inode on the same volume. If the project and home are on different drives, the locator flags `dataHomeRequired`. Before the first repair, pass `--data-home ABSOLUTE_DIRECTORY` to every project command. Choose an existing private directory on the project volume, outside the project. State is stored beneath its `.pit-stop/state`.
- Windows replacement needs system Windows PowerShell with metadata inspection available. Protected metadata or an incompatible storage volume leaves a candidate.
- Linux replacement uses the system Python 3 standard library for metadata checks. Use a native Linux filesystem under WSL. Windows-mounted 9P volumes cannot establish the same metadata guarantees.
- macOS has a BSD metadata inspection path. It needs native testing before an enhanced-support claim.
- Unknown code and approved builds or installs require the Linux restricted backend. Use `doctor` to inspect actual tools. A trusted local test requires separate authorization as described in [Security](../SECURITY.md).

## Optional Claude guard

On hosts that support direct command arguments and blocking launch failures, inspect the `claudeHook` object returned by install or update. Add that object to the array at `hooks.PreToolUse` in trusted user settings. It uses absolute paths to the chosen Node executable and installed guard. Keep other entries. Refresh the registration if either path changes. Remove it before uninstalling.

The repository's [.claude/settings.json](../.claude/settings.json) is for this trusted checkout with Bash or Git Bash. Never copy project-relative hook commands into global settings. The legacy wrapper and extensionless entry remain available. The guard requires Node.js 22+. A successful stand-alone hook test does not certify live host enforcement.

## Update and uninstall

From the desired trusted release, run the appropriate command.

```sh
node bin/pit-stop.mjs update
node bin/pit-stop.mjs uninstall
```

Uninstall also works from the installed engine. Remove a separate plugin with that host's own manager. Existing user changes and unexpected files stop replacement. Inspect and preserve them first. An interrupted installation can leave an install lock or retained swap directories. Confirm no installer is active, preserve all copies and reconcile them before reinstalling. Never delete a run directory as an installation fix.
