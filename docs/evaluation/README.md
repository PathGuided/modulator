# Pi Modulator Evaluation Protocol & Blinding Standards

This directory defines the pre-registered evaluation protocols, blind grading contracts, and stack-pack evaluation standards for Pi Modulator (Steps 3–5 of the framework plan). All protocols in this directory are frozen and versioned before paid evaluation runs start.

## Document Map

| Document | Purpose |
| --- | --- |
| [`timing-and-frontier-protocol.md`](timing-and-frontier-protocol.md) | Pre-registered Step 5 experimental designs testing the **timing hypothesis** (5 fixed-text arms + separate live-facts test) and **product vs. frontier** value (4 arms including a rules-only ablation), with formulas, task-clustered uncertainty, margins, stopping rules, and `"not enough runs"` verdict criteria. |
| [`grader-and-holdout-contract.md`](grader-and-holdout-contract.md) | Held-out repository selection, freezing, anti-contamination controls, blind grading contract, pre-flight grader checks, and `scripts/ab.mjs`-compatible manifest and check-report interfaces. |
| [`typescript-node-stack-eval.md`](typescript-node-stack-eval.md) | Settled Decision #3: independent TypeScript-on-Node evaluation repository selection, two concrete candidate stack rules with observable `expect` detectors, silent-trial screening plan, and anti-contamination checklist. |

## Evidence Hierarchy: What Each Method Can and Cannot Establish

Different evaluation methods answer different questions. Do not promote a weaker method's output into a stronger claim.

| Method | What It Measures | What It Cannot Establish |
| --- | --- | --- |
| **Offline replay** (e.g., frozen PG17 traces) | Deterministic rule matching, conflict resolution, budget enforcement, and detector coverage at zero API cost. | Whether a rule changes agent behavior, improves task quality, or lowers cost. |
| **Silent trial (`MODULATOR_SHADOW=1`)** | Opportunity frequency, detector false-positive/unknown rates, and baseline self-recovery under the rest of the active pack. | Causal treatment effect of delivering the rule or end-to-end cost delta. |
| **Pre-trigger 1-turn continuation screening** | Cheap check of whether enabling a single rule moves next-turn behavior from identical saved pre-trigger checkpoints. | Downstream task pass rate, side effects on later turns, or total workflow cost. |
| **Single-rule paired A/B (Step 4)** | Marginal effect of one rule (enabled vs. disabled, holding the rest of the pack fixed) on fresh tasks, including budget substitution. | Whether timing specifically drove the gain, or whether the full product matches a frontier model. |
| **Pre-registered Step 5 Timing study** | Whether point-of-failure delivery beats upfront `AGENTS.md` text and yoked non-trigger reminders under fixed tools and budgets. | Whether the affordable model reaches frontier-grade quality. |
| **Pre-registered Step 5 Product vs. Frontier study** | End-to-end pass rate and total cost per passing task (including failures, review, repair, retries, and timeouts) relative to stock and a named frontier model. | Mechanism of individual rules (except the explicit in-session rules vs. `Review` ablation). |

## Blinding & Information Firewall

Held-out benchmarks lose validity the moment pack authors inspect held-out prompts, hidden checks, or failure transcripts and adjust rules in response. Evaluation runs enforce a strict firewall across three boundaries:

| Role / Boundary | Allowed Access | Strictly Prohibited |
| --- | --- | --- |
| **Pack Authors & Rule Tuners** | Universal/stack/team rule code, public detectors, development/tuning repositories, silent-trial logs from dev repos, aggregate Step 5 scorecards after a frozen run completes. | Reading held-out task prompts, hidden grader tests, reference patches, or run-level failure transcripts from active held-out repositories. |
| **Evaluation Maintainers & Blind Graders** | Held-out repository mirrors, pinned `base_sha` checkouts, private `tasks.json`, hidden graders, `blind-map.json`, execution harness. | Editing rule packs during an active evaluation cycle, exposing arm labels or model IDs to graders, or peeking at interim scores to stop early for a win. |
| **Public Repository (`PathGuided/pi-modulator`)** | Evaluation protocols, schemas, harness scripts (`scripts/ab.mjs`), anonymized/aggregate results, and proof bundles from cleared or retired benchmarks. | Storing active held-out task prompts, hidden test assertions, reference solutions, private grader paths, or unredacted secrets. |

### Holdout Contamination Rules

A held-out repository or task suite is **contaminated** and must be retired from held-out reporting if any of the following occur:

1. A pack author reads a held-out task specification, hidden grader check, or failure transcript and subsequently modifies a rule, detector, prompt, or budget.
2. An agent subprocess accesses outbound network resources other than the configured model API endpoint during a run (risking lookup of upstream commits or PRs).
3. A task's solution commit or patch was present in the working copy's `.git` history, stashes, tags, or sibling run directories.
4. A grader changes after paid evaluation runs begin (if a genuine grader bug is discovered, fix it, disclose the bug, invalidate affected runs, and re-run cleanly).

Once a held-out suite is retired (for example, to publish a full reproducible walkthrough), move it to the public archive/development tier and never count it as an unseen holdout again.

## Publication Commitment

For every pre-registered Step 5 run, PathGuided commits to publishing the frozen protocol hash, pack digests, model identifiers, full task-clustered results, cost per passing task (including failed attempts), and verdict — including null results, regressions, and `"not enough runs"` outcomes — using only artifacts cleared for public release.
