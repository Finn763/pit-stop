# Own a change

- Use one group ID per root cause. Keep required companion changes together. Name prerequisite groups explicitly. Avoid opportunistic cleanup outside the affected path.
- Submit exact replacements or edit the isolated draft returned by the engine. Read the actual resulting diff, including added files. Never edit the source copy used as the merge ancestor.
- For refactors, preserve results, errors, side effects and ordering. Remove only code made obsolete by this change.
- For bugs, prefer a stable reproduction. Add a new test file if the project has no failing check. Keep the test active on both sides of the comparison.
- Never weaken an assertion, change the expected answer to fit a defect, suppress a warning or bypass checks.
- Track attempts per cause. Try a different approach only with new evidence. An unavailable environment calls for revalidation when restored. Reusing a rejected patch under another name earns no new attempt.
- Resolve conflicts only on fresh evidence. The engine checks live content before writing. Never reset, stash, checkout, clean or stage to obtain a convenient baseline.

## Basic repair

- Return a separate UTF-8 unified diff per independent change in the response. Use exact current lines, context and paths with a/ and b/ prefixes. Preserve local edits.
- Include the issue, dependency list, risk, expected result, verification command and missing evidence. Keep sensitive or ambiguous changes at proposal level.
- When the user supplies a separate output location, store patches only there. Keep the target untouched. A proposed patch has no delivery credit.
- Use the [handoff](../templates/run.md) in conversation when the host has no trusted persistent run store.
