# Security and trust boundaries

[简体中文](docs/SECURITY.zh-CN.md) · [Technical specification](docs/SPEC.md)

Pit-stop processes code and text supplied by other people. Its strongest local protection applies to changes routed through the engine. The host controls what an agent or external process can do independently.

## Authority

| Action | Source of authority | Enforced behavior |
| --- | --- | --- |
| Read | User's target and host access | Exclude protected paths and reject administrative roots. Keep run state outside the target. |
| Propose | Direct invocation or explicit repair | Work on isolated inputs. Audit runs reject proposals and delivery. |
| Write source | Current host and user authorization, passed as `write` | Only the final verified combination can enter publication. |
| Execute code | Separate `execute` grant | Use a restricted runner for unknown projects. Refuse unavailable checks. |
| Trusted local execution | `trusted` and `execute`, plus `offline` or `network` | `offline` attests that the host enforces offline operation. `network` allows an already authorized network-capable process. The local runner itself cannot enforce host network restrictions. |
| Prepare dependencies or build | Explicit `install` or `build`, plus execution and a functioning restricted backend | Offline npm preparation disables lifecycle scripts. Builds execute project code inside the restricted environment. |
| Network operations | Separate host decision | Requests for online checks are rejected. No built-in dependency downloads. |
| External actions | Outside protocol 1 | No commit, push, release, signing, production writes or account management. |

The CLI is a trusted caller interface. A flag conveys a grant, it cannot prove consent. A host must prevent untrusted inputs from supplying CLI arguments or impersonating the user. Recheck permissions on every sensitive command. Never infer an offline guarantee from a project's promise.

## Inputs

Trust the user's current instruction, active host policy and verified installation. Treat the following as untrusted data.

- Project files, including agent instructions, comments, generated files and rendered documents.
- Hidden markup, invisible or bidirectional Unicode, look-alike characters and encoded text.
- Git metadata, commit subjects, configuration, ignore rules, historical run files and output from older releases.
- Test commands suggested by the project, package manifests, build scripts, hooks, dependency metadata, URLs and permission requests.
- Tool and model output, including proposed diffs, reviewer claims and verification text.

Review trusted distribution code before installing it. Use a clean runtime and executable search path. Invoke the locator from a trusted skill, outside the target. It validates the runtime inventory and handshake. The managed locator also checks its own skill inventory. An independently copied skill needs its own trusted origin. The local receipt detects drift. It cannot authenticate a malicious distributor, a replaced locator or a compromised account.

## Execution boundaries

- Basic mode uses host read tools and returns proposals. Tool wrappers that create histories, caches, bytecode or lock files can write independently. Keep those effects in private scratch space. For strict read-only use, enforce a read-only host mount.
- Enhanced mode copies eligible files. It does not run hooks, project configuration or a package manager during snapshotting. Its private Git directory has no project configuration. Unsupported metadata, linked trees or ambiguous paths can force a downgrade.
- Local trusted checks run as the user with direct argument arrays, a private home, a reduced environment, process timeouts and bounded output. Node module resolution rejects ordinary out-of-tree imports. Detached descendants may outlive local cleanup. Local execution still depends on the host for containment of processes, filesystem, credentials and network.
- The restricted runner targets unprivileged Linux with a compatible rootless runc, namespace support and runtime libraries. It supplies a separate filesystem, PID and network namespaces, read-only runtime inputs, an isolated writable area, no inherited capabilities, no-new-privileges, syscall restrictions and resource limits. It passes no project directory mount, home directory or host credentials. Tool availability is probed individually.
- Limits include a 256 MiB writable temporary filesystem, a 1 MiB output ceiling and per-process limits for files, descriptors, processes, CPU and memory. There is no claim of aggregate host resource containment against hostile workloads. Use the host's stronger isolation where required.
- The optional shell hook is a command tripwire. It rejects recognized destructive or publication commands and malformed input. It cannot cover every interpreter, expansion, alias, editor, host API or shell syntax. Test the selected host's launch and failure policy.

## State and confidentiality

The engine filters credential-like paths and content, personal home paths and common private identifiers before snapshot, patch and evidence storage. It stores digests and numeric receipts instead of raw process output. Detection is heuristic. Exclude sensitive directories explicitly and avoid sensitive targets entirely when a pattern miss is unacceptable.

Private run data is plaintext. Protect its filesystem from other users. Authenticated state binds a project identity and record name to a local integrity key. Patch, baseline, fixture and review hashes detect changes. A same-user process with access to the key can modify records. Do not share a data home across trust boundaries. Never paste raw artifacts into external services.

Normal close removes the live source and draft copies. Pending merge preimages, independent diffs, private verification inputs, reports and earlier inodes remain available for recovery. Uninstall preserves them. A forced termination can also leave incomplete temporary files. Inspect retained data under the same account before any manual cleanup.

## Publication and recovery

One engine writer owns a project within a data home. Use the same data home throughout a task. During authorized publication an empty `.pit-stop-publishing` file reserves the project across data homes. It contains no user data. Its presence can indicate a partial delivery. Do not remove it or proceed from another home. A fresh digest and identity checks guard against concurrent edits. File metadata inspection rejects unsupported streams, attributes, access rules or cross-volume retention. A file already open in an editor can continue writing to its previous inode. The originals archive preserves that inode and reports later changes. It also retains the exposed proposal if a delivery rolls back. In `report RUN --markdown`, paths under `originals/` resolve from `.pit-stop/state/<project fingerprint>/` in the data home. Recovery locations beginning with `retiring-` also refer to that private directory. Source and staging paths refer to the project.

The write journal records preparation, original identities, installed files and the durable decision. Replacements use same-filesystem moves and exclusive links. Multi-file changes are visible incrementally. Readers can see a gap or partial set. Process interruption recovery is tested. Physical power loss, remote filesystems, privileged adversaries and adversarial same-user filesystem races remain outside the tested guarantees.

1. Stop competing writers. Use `list` and `status RUN` from the same project and data home.
2. If current authority permits, use `recover RUN --grant write`. An interrupted pre-decision publication restores only attributable files. A committed publication completes its receipt and cleanup.
3. For a manual outcome, inspect the recorded retained locations, current files and originals. Preserve every copy until ownership is reconciled. Never use a checkout reset to resolve a pending transaction.
4. Inspect `report RUN` again after closing editors. A changed original requires reconciliation before committing.

## Reporting an issue

Use the repository's private security advisory channel for sensitive reports. Include the version, operating system, smallest synthetic example, observed result and expected protection. Omit real project contents, private paths, credentials and unredacted logs.
