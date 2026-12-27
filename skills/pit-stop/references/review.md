# Review the change

- Inspect actual group diffs against the requirement, established conventions and caller behavior. Include new files, dependencies, errors and orphaned code.
- Low-risk changes may use a deliberate self-check. Record the reviewed behavior and limits.
- Treat public interfaces, permissions, persistent formats, major cross-module effects and uncertain safety boundaries as high risk. Raise the risk even if mechanical detection missed it.
- For high risk, request the review packet after successful verification. Give a fresh independent context only the requirement, relevant code, patch and verification evidence. Exclude planning, rationale, prior verdicts and the fixer's conversation.
- Ask the reviewer to work read-only, avoid delegation, list overlooked behavior and return an explicit approval or rejection with evidence. Never attest independence for a self-review.
- A new acceptance input can invalidate the ticket. Review the fresh packet before delivery.
- Without independent review, leave high-risk changes as candidates. Keep unrelated verified groups moving.
