# Verification

- Choose a command that actually exercises the changed behavior. Confirm the affected caller boundary. Use a complete suite when the impact is unknown.
- Inspect the baseline, result, exit status and counts. Distinguish a command that ran, a passing assertion, a targeted check and a full suite. Report exactly what the engine executed.
- Reproduce bugs on the original input. Confirm the same check turns green. Where reproduction is infeasible, record the limitation and require targeted plus full checks. Never claim reproduction without evidence.
- For a refactor, confirm unchanged behavior before and after. For performance, use the same workload, setup, units and direction, repeat comparable measurements and inspect variance.
- A stable unrelated failure needs its own command, repeated baseline failure and matching output. Record it as a failure and require separate passing coverage. Ambiguous failures block the group.
- A check that never ran, ran zero tests or depended on weakened assertions provides no acceptance evidence.
- High risk requires both targeted and full checks plus independent review.
- Require combined validation on the current project contents. If groups conflict, recheck the surviving set before delivery. A previously green group alone cannot authorize a write.
- Keep failing or unavailable checks visible. An interrupted run must resume from the authenticated record and recheck stale evidence.
