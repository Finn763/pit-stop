# Investigate a project

## Map before choosing depth

- List modules, languages, entry points, manifests, dependency edges, data flows, existing checks, critical user journeys and risk boundaries. Include packages outside a named scope in the inventory.
- Start with the user's scope. Combine impact, callers, complexity, churn and missing coverage to select deeper investigations. Revisit stable payment, permission or storage code when its impact warrants it.
- Use safe read-only inspection for basic mode. Skip VCS commands when the metadata itself is untrusted.
- Distinguish file names inventoried, content sampled, code paths investigated and gaps. A static association with a test provides a lead. Confirm the assertions and exercised branches.
- Give each available reader one disjoint module and one question. Readers return evidence only. Prohibit edits, recursion and redundant assignments. With no independent contexts, work serially. Leave heavy checks to the engine.

## Decide what counts

- Compare behavior reachable from real entry points with the requested contract. Check that code, docs and tests agree.
- Look for incorrect behavior, compatibility breaks, failed invariants, slow paths, duplicated or unreachable logic, needless complexity and missing verification. Avoid changes that only rearrange working code.
- Inspect permissions, trust boundaries, tenant isolation, escape handling, data lifetime, concurrency and error propagation defensively. Trace a real effect before assigning severity.
- Cite a relative file, line, trigger, actual result and expected result. Disambiguate repeated lines with the calling path. Record a distinct root cause once.
- Rate severity, confidence, repair risk and expected benefit separately. Use confirmed for evidence strong enough to fix, likely for incomplete corroboration, speculative for hypotheses.
- Explain cost and the minimal remedy. Prioritize serious defects, then cheap supported improvements. Reopen an intentional decision only with new contrary evidence.
- When nothing warrants action, state what was investigated and what remains uncertain.
