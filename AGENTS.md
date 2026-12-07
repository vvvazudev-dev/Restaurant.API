# Restaurant.API agent instructions

Start with [project context](docs/project/context.md), [workflow](docs/project/workflow.md), and [shared engineering standards](docs/standards/engineering.md). Use the [.NET](docs/standards/dotnet.md), [PostgreSQL](docs/standards/postgresql.md), and [security](docs/standards/security.md) standards as applicable. Shared role definitions live in `.codex/agents/` and procedures in `.agents/skills/`. The Business Analyst is the sole product-owner contact for requirements. Use the existing cloud checkouts. Create a worktree only on explicit request.

## Lean Development and Token Efficiency Policy

- Deliver the approved functionality with the minimum necessary code, complexity, token use, and execution time. Apply KISS, YAGNI, and DRY. Prefer readable, maintainable code and reuse existing components, services, utilities, and approved libraries. Add abstractions, interfaces, wrappers, patterns, or layers only when the task needs them. Keep unrelated working code intact.
- Read only relevant files and avoid repeating repository or requirement analysis. Use the existing project context and keep one concise module checkpoint with the approved version, relevant commits, completed checks, and next action. Use deterministic commands or scripts for routine operations.
- Delegate only when a specialist provides measurable value or independent verification is required. Give each agent only its relevant scope, files, contracts, and acceptance criteria. Match reasoning effort, communication, documentation, and updates to task complexity. Add comments, samples, docs, or tests only when they serve a distinct need.
- Run targeted tests while implementing. Reuse successful results when the relevant code and conditions are unchanged, and rerun affected checks or required final gates. Complete applicable UI, API, and database integration and all mandatory checks, including independent QA and code review, before opening coordinated PRs.
- Preserve approved requirements, architectural boundaries, tenant isolation, security controls, and financial correctness. Save progress at usage limits and resume from the checkpoint. Purchase additional credits only with explicit owner approval. Report actual token consumption when available and label unavailable measurements as unavailable.

## Mandatory GitHub Governance

These rules apply to the Orchestrator and every agent, subagent, skill, script, and automated workflow in this and future phases.

1. Never push directly to `main`.
2. Create a dedicated feature branch from the verified upstream base and publish it only to the corresponding AI fork.
3. Submit completed changes through an authorized pull request from the AI fork to the matching upstream.
4. Never merge, squash-merge, or rebase-merge a pull request.
5. Never enable automatic merging.
6. Never bypass or modify branch protection rules.
7. Reserve requirement approval and upstream PR approval for the human owner.
8. Wait for explicit human approval of the exact requirement version before implementing it.
9. Reserve all pull request merging for the human owner.
10. Stop and report any governance violation immediately.

The human owner is `viZnu-vaZudev`. Codex uses `vvvazudev-dev` for GitHub. The originals are `viZnu-vaZudev/Restaurant.API` and `viZnu-vaZudev/Restaurant.UI`. The writable development forks are `vvvazudev-dev/Restaurant.API` and `vvvazudev-dev/Restaurant.UI`. Obtain and verify an owner-authored decision on the exact requirement version before implementation. Obtain explicit authorization before publishing a pull request and record it separately.

Verify the authenticated identity and repository pairing before work and before remote mutations. Stop dependent work and report any unexpected or unverifiable identity, callable owner connection, or incorrect repository or PR direction. Keep owner sign-in and merging outside the agent-accessible browser context. Follow the canonical API workflow for approval verification, fork synchronization, and publication.

## Identity UI presentation

For UI-related API identity tasks, read and apply the sibling UI checkout's [restaurant-ui skill](../Restaurant.UI/.agents/skills/restaurant-ui/SKILL.md). Resolve and verify that checkout before changing presentation. Identity styles must reuse its shared foundation and design-system assets through linked build content; do not duplicate design tokens or weaken authentication, MFA, antiforgery, or CSP controls.
