# CHANGELOG

## v1.0.0 · Prepared for release

- Added the on-demand local engine, standalone basic mode, verified installation, update and removal.
- Made diagnosis read-only and organized investigation by project structure, scope, risk and evidence.
- Added private working baselines, isolated drafts, dependency-aware patches and resumable run records.
- Added before/after validation, explicit authority, high-risk review tickets, final combination checks and recoverable delivery.
- Added individual candidate inspection, revalidation, application and discard, with Markdown and JSON reports.
- Added phase accounting across attempts, stronger cross-platform command guards and controlled A/B/C evaluation.

[Migration notes](docs/release-notes/v1.0.0.md) · [中文](docs/release-notes/v1.0.0-zh-CN.md)

The optional guard retains the original command cases and adds PowerShell and nested command coverage. It uses Node.js 22+ and the legacy launcher names. The current matrix covers 314 command and JSON inputs.

## v0.4.0

The L2 guardrail is launched through `hooks/run-hook.cmd`, a polyglot that finds bash on Windows
itself and propagates the hook's exit code — the old `bash .../block-destructive.sh` command
could silently do nothing, and the hook lost its extension so the host stops prepending `bash`.
The round counter and both ledgers moved to `<target>/.pit-stop/run.md`: a compaction can no
longer hand a run free rounds or repeat a fix, and a resumed run reads the disk instead of
restarting. Consistency check 9 pins the ledger contract. The run-loop diagrams were repinned
to the current revision, so they no longer link the removed `block-destructive.sh` path.
Full notes: `docs/release-notes/v0.4.0.md` ([中文](docs/release-notes/v0.4.0-zh-CN.md))

## v0.3.2

CI installs and loads the plugin for real; the consistency gate checks manifest version sync
and Hermes registration, and stops passing on an empty scan. A per-phase pass bounds what a
run reports (noise classes out, an undowngradable floor, a unique evidence anchor), states
the trust boundary for untrusted input, separates the review from the fix lane, and opens
Remaining with one `Next:` action. `SECURITY.md` added.
Full notes: `docs/release-notes/v0.3.2.md` ([中文](docs/release-notes/v0.3.2-zh-CN.md))

## v0.3.1

Hermes plugin registration fixed (`hermes plugins doctor` now exits 0), hub installs
unblocked (scanner caution → safe), and the plugin installer downgraded from a hard
block to a confirmation prompt.
Full notes: `docs/release-notes/v0.3.1.md` ([中文](docs/release-notes/v0.3.1-zh-CN.md))

## v0.3.0

Ideas leaves Report and becomes phase 5 — six phases now: load → find → propose → fix →
ideas → report. The run-loop diagram is regenerated with archify for both locales and its
specs are committed, and CI gains a consistency gate that fails on five-phase drift.
Full notes: `docs/release-notes/v0.3.0.md` ([中文](docs/release-notes/v0.3.0-zh-CN.md))

## v0.2.0

Guardrail hardening (security checklist, attempts ledger, behavior-preservation 4 questions)
+ per-phase references split (audit/fix/review/report).
Full notes: `docs/release-notes/v0.2.0.md` ([中文](docs/release-notes/v0.2.0-zh-CN.md))

## v0.1.2

Self-bootstrap run: hook rewritten (no jq/grep, fail-closed, command-position rm +
git rm + find -delete), fake install claims removed, GEMINI.md upgraded, SPEC/README synced.
Full notes: `docs/release-notes/v0.1.2.md` ([中文](docs/release-notes/v0.1.2-zh-CN.md))

## v0.1.1

README and install experience. Skill body unchanged.
Full notes: `docs/release-notes/v0.1.1.md` ([中文](docs/release-notes/v0.1.1-zh-CN.md))

## v0.1.0

First usable release: cross-runtime skill, five phases, three-layer guardrails,
six-harness adapters, run-loop diagram.
Full notes: `docs/release-notes/v0.1.0.md` ([中文](docs/release-notes/v0.1.0-zh-CN.md))
