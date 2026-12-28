# Modulator Evaluation Protocol & Blinding Standards

PathGuided's 28-scenario [Workhorses research study](https://pathguided.com/reports/workhorses) ([pathguided.com](https://pathguided.com)) evaluated end-to-end runtime modulation and isolated verification across low-cost workhorse models and frontier baselines. Use the pre-registered protocols below to isolate individual mechanisms—trigger timing vs. upfront `AGENTS.md`, live runtime facts, single-rule paired lift, and rules-only vs. isolated review—before paying for new held-out runs.

The [holdout contract](grader-and-holdout-contract.md) defines blind grading, the [TypeScript plan](typescript-node-stack-eval.md) screens individual rules, and the [timing and frontier protocol](timing-and-frontier-protocol.md) tests the two product claims. Freeze the protocol version and the completed study manifest together.

**Implementation status.** [The A/B runner](../../scripts/ab.mjs) supports development trials. Official runs require additional controls for isolation, identical inputs, treatment assignment, shared budgets and detached grading. Verify those controls in a rehearsal before using a holdout.

## Document Map

[Log an intervention trial](../../research/trials/README.md) to register a hypothesis, compare paired decisions or record a past result with its limitations.

| Document | Purpose |
| --- | --- |
| [Current pinned OpenRouter providers](../current-pinned-providers.md) | Officially supported pinned OpenRouter testing endpoints (`allow_fallbacks: false`), live pricing (`$/1B`), and verification rules for intervention trials. |
| [Independent grading pilot](independent-pilot.md) | Compare final patches from stock Pi, static guidance, runtime rules and isolated review on two public tasks where local tests miss defects. |
| [Behavior probes](../behavior-evaluation.md) | Rehearse a TypeScript verification gate and opposite pytest policies offline, then measure first decisions and recovery separately with a model chooser. |
| [`timing-and-frontier-protocol.md`](timing-and-frontier-protocol.md) | Pre-registered experimental designs testing the **timing hypothesis** (5 fixed-text arms + separate live-facts test) and **product vs. frontier** value (4 arms including a rules-only ablation), with formulas, task-clustered uncertainty, margins, stopping rules, and `"not enough runs"` verdict criteria. |
| [Grader and holdout contract](grader-and-holdout-contract.md) | Repository selection, isolation, blind grading, grader qualification and the parts of the file formats shared with the A/B runner. |
| [TypeScript on Node](typescript-node-stack-eval.md) | Independent repository selection, two bundled stack rules and how to screen them without exposing holdouts. |

## Evidence Hierarchy: What Each Method Can and Cannot Establish

Different evaluation methods answer different questions. Do not promote a weaker method's output into a stronger claim.

| Method | What It Measures | What It Cannot Establish |
| --- | --- | --- |
| **Offline replay** (e.g., frozen PG17 traces) | Deterministic rule matching, conflict resolution, budget enforcement, and detector coverage at zero API cost. | Whether a rule changes agent behavior, improves task quality, or lowers cost. |
| **Silent trial of one candidate** | Opportunity frequency, detector errors and self-recovery with the rest of the pack active. Global `MODULATOR_MODE=silent` observes the whole profile and answers a different question. | Causal effect of delivering the rule or end-to-end cost change. |
| **Pre-trigger 1-turn continuation screening** | Cheap check of whether enabling a single rule moves next-turn behavior from identical saved pre-trigger checkpoints. | Downstream task pass rate, side effects on later turns, or total workflow cost. |
| **Single-rule paired A/B** | Marginal effect of one rule (enabled vs. disabled, holding the rest of the pack fixed) on fresh tasks, including budget substitution. | Whether timing specifically drove the gain, or whether the full product matches a frontier model. |
| **Timing study** | Pass rates under triggered and scheduled reminders, with upfront guidance as a separate comparison. | A pure timing effect when delivery counts or execution order differ, or frontier-level quality. |
| **Pre-registered Product vs. Frontier study** | End-to-end pass rate and total cost per passing task (including failures, review, repair, retries, and timeouts) relative to stock and a named frontier model. | Mechanism of individual rules (except the explicit in-session rules vs. `Review` ablation). |

## Blinding & Information Firewall

Keep the people tuning the pack separate from the people running and grading the study. Limit access for their tools and subprocesses in the same way.

| Role / Boundary | Allowed Access | Prohibited |
| --- | --- | --- |
| **Pack Authors & Rule Tuners** | Universal/stack/team rule code, public detectors, development/tuning repositories, silent-trial logs from dev repos, aggregate held-out scorecards after a frozen run completes. | Reading active task prompts, hidden checks, reference patches or individual run transcripts. |
| **Evaluation coordinator** | Private suite, arm assignments, run outputs, execution harness and the sealed `blind-map.json`. | Tuning the pack, showing assignments to graders, or using interim results to stop for a win. |
| **Blind graders and adjudicators** | Pinned task base, frozen grading material and submissions identified by opaque IDs. | Accessing the map, arm or model labels, run directories, telemetry or execution order. |
| **Public repository** | Protocols, harness, aggregate results and reviewed exports from retired suites. | Publishing active task inputs, hidden tests, reference solutions, private paths or secrets. |

### Holdout Contamination Rules

Retire the affected suite from held-out reporting in any of these cases.

1. A pack author sees an active task specification, hidden check, reference solution or run transcript. Retire the exposed suite before further tuning.
2. An agent subprocess accesses outbound network resources other than the configured model API endpoint during a run (risking lookup of upstream commits or PRs).
3. The agent could access a solution commit, patch, sibling run or grader through the working copy, Git history or host filesystem.
4. The grader changes during paid evaluation. Invalidate affected results and disclose the defect. A corrected study needs a new frozen bundle, fresh unexposed holdouts and a new registration.

Retirement is permanent. Keep the suite private until its contents are cleared for release. Only cleared materials may move to a public archive.

## Publication Commitment

For every registered held-out study, publish the frozen protocol and manifest hashes, pack digests, model identifiers, aggregate results with task-clustered intervals, cost per pass including failed attempts, and the verdict. Include stopped studies, null results, regressions and “Not enough runs”. Keep task-level data private while the suite is active.
