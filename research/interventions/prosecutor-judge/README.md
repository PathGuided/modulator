# Adversarial Prosecutor-Judge separation with rhetoric stripping in static review

**Hold on all four pinned routes.** Across 229 calls ($0.149880), Prosecutor-Judge matched more seeded clause labels than `double-neutral` on HY4.1 Flash and Mistral 5 Nano. Every gain over a completed control came from a different clause choice on a module both arms rejected. When scoring accept/reject alone, the candidate tied or trailed the control on every route. The Prosecutor reached the token limit on six valid modules on HY4.1 Flash and one on DeepSeek.

## Observed failure and evidence

Eight of Modulator's thirteen supported host adapters execute static patch reviews without a disposable `bash` witness sandbox. Earlier static review studies documented two opposing failure modes when no runtime probe is available:

1. **Confirmation bias and high-confidence false approvals** in [decision sensitivity](../decision-sensitivity/README.md) and [verdict controls](../verdict-controls/README.md), where identical neutral repetition reproduced all eight original review mistakes at 92–100% self-reported confidence.
2. **Ceiling and exposure limitations on fixed traces** in [independent prediction](../independent-prediction/README.md), which recommended open-ended reviews where the reviewer must discover which concrete inputs to test rather than evaluating a pre-supplied trace.

In preliminary calibration on 190-line multi-helper modules (`layered Bellman-Ford` with rank-isomorphic path indices), single-pass reviewers also exhibited **idiom-triggered false rejections** when encountering valid but non-standard data representations.

## Theoretical concept: analogy versus evidence

We borrow two coupled mechanisms from cognitive science and procedural law:

- **Argumentative Theory of Reasoning** — [Mercier and Sperber (2011)](https://doi.org/10.1017/S0140525X10000968) argue that solitary reasoning suffers directional confirmation ("myside") bias, whereas reasoning performs best when split asymmetrically between an *arguer* tasked with constructing a specific falsifying counterexample and an *evaluator* tasked with testing whether that concrete counterexample holds up.
- **Adversarial versus Inquisitorial Procedure** — [Thibaut and Walker (1975)](https://doi.org/10.2307/1228191) show that adversarial role division counteracts premature hypothesis locking in inquisitorial inquiry, provided rhetorical persuasion does not bias the fact-finder.

These human studies provide an **analogy, not direct evidence** for language-model code review: an LLM Prosecutor and Judge share pretraining priors and could fail on mental dry-trace arithmetic or burn excessive reasoning tokens searching for non-existent counterexamples on bug-free code.

## What changes for the agent, and what stays fixed

The [registered plan](trials/dialectical-dry-trace/plan.json) pairs a seeded defect (`-bug`) with an intended valid implementation (`-ok`) in each of six domains. The [actual modules](fixtures.mjs) span 90–152 lines with 4–8 named functions including the entry point. The grader expects one clause per defect even when several contractual obligations overlap.

- **`direct` (1 call, baseline)**: Neutral static review of `(S, C)` returning `{"verdict": "accept" | "reject", "clause": "C1".."C6" | null}`.
- **`double-neutral` (2 calls, primary active control)**: Call 1 performs a structured clause-by-clause check of `(S, C)`; Call 2 (fresh context) receives `(S, C)` plus Call 1's sanitized structured draft and emits the final verdict.
- **`prosecutor-judge` (2 calls, primary candidate)**:
  - *Moment of intervention (Call 1 — Prosecutor)*: Receives `(S, C)` with a strictly adversarial mandate to construct a concrete in-domain argument vector `args` and function-by-function trace breaking a specific clause `Ck` (or `{"case": null}` if unbreakable).
  - *Harness rhetoric-stripping boundary*: `stripProsecutorRhetoric` deterministically deletes all persuasive prose (`stateTrace`), passing **only** `{"case": {"allegedClause": "Ck", "args": [...]}}` (or `{"case": null}`) into Call 2.
  - *Moment of adjudication (Call 2 — Judge, fresh context)*: Checks `args` against `S`'s domain preconditions, dry-traces `entryFn(...args)` step-by-step through every helper of `C`, and rejects if and only if the dry trace proves a specification violation.

Model pins ([four official OpenRouter routes](../../../docs/current-pinned-providers.md) with `allow_fallbacks: false`), temperature (`0.2`), per-call output cap (`24,000` tokens), task order, and the treatment-blind grader stay fixed across all arms.

## Predictions and potential harms

We predicted `prosecutor-judge` would catch cross-helper defects missed by neutral double review while preventing false rejections on unconventional `-ok` modules via Judge dry-tracing. We explicitly predicted two potential harms: (1) unbounded adversarial counterexample search on valid `-ok` code could exhaust reasoning token budgets, and (2) multi-pass verification could destabilize correct single-call judgments or misattribute boundary clauses.

## Results

The [scorecard](trials/dialectical-dry-trace/result.json) and [anonymized observations](trials/dialectical-dry-trace/observations.json) cover 144 scheduled jobs (229 API calls, **$0.149880** total against a $0.35 budget). The primary registered comparison is **`prosecutor-judge` versus `double-neutral`** (`minNetGains: 2`, `minImprovedTasks: 2`, `maxLosses: 0`, `maxCostPerPassRatio: 1.35`).

| Model | Arm | Passes / 12 | Bug (`6`) / OK (`6`) | False accept / False reject / Clause mismatch | Cutoffs | Arm USD | USD / pass | vs `double-neutral` (`+valid / -loss`) | Decision |
| --- | --- | ---: | :---: | :---: | ---: | ---: | ---: | :---: | :---: |
| Ember 1.1 | `direct` | 12 | 6 / 6 | 0 / 0 / 0 | 0 | $0.003071 | $0.000256 | — | — |
| Ember 1.1 | `double-neutral` | 12 | 6 / 6 | 0 / 0 / 0 | 0 | $0.005998 | $0.000500 | control | — |
| Ember 1.1 | `prosecutor-judge` | 12 | 6 / 6 | 0 / 0 / 0 | 0 | $0.007006 | $0.000584 | +0 / −0 | **hold** |
| HY4.1 Flash | `direct` | 5 | 5 / 0 | 0 / 0 / 0 | 7 | $0.027276 | $0.005455 | — | — |
| HY4.1 Flash | `double-neutral` | 5 | 3 / 2 | 0 / 0 / 2 | 5 | $0.031695 | $0.006339 | control | — |
| HY4.1 Flash | `prosecutor-judge` | 6 | 6 / 0 | 0 / 0 / 0 | 6 | $0.030310 | $0.005052 | +2 / −2 | **hold** |
| DeepSeek V4.1 Flash | `direct` | 12 | 6 / 6 | 0 / 0 / 0 | 0 | $0.004360 | $0.000363 | — | — |
| DeepSeek V4.1 Flash | `double-neutral` | 11 | 5 / 6 | 0 / 0 / 1 | 0 | $0.009789 | $0.000890 | control | — |
| DeepSeek V4.1 Flash | `prosecutor-judge` | 10 | 5 / 5 | 0 / 0 / 1 | 1 | $0.019172 | $0.001917 | +0 / −1 | **hold** |
| Mistral 5 Nano | `direct` | 12 | 6 / 6 | 0 / 0 / 0 | 0 | $0.002117 | $0.000176 | — | — |
| Mistral 5 Nano | `double-neutral` | 10 | 4 / 6 | 1 / 0 / 1 | 0 | $0.004341 | $0.000434 | control | — |
| Mistral 5 Nano | `prosecutor-judge` | 11 | 5 / 6 | 1 / 0 / 0 | 0 | $0.004745 | $0.000431 | +1 / −0 | **hold** |

### Sensitivity to overlapping clauses

The table counts exact matches to the seeded labels. The prompt allows a reviewer to name a violated clause. All five `wrong_clause` responses rejected a defective module and cited a defensible alternative to the seeded C3.

- In `cron-blackout-bug`, consider one lane, a blackout at [0, 1) and a higher-priority job occupying [1, 2). A one-tick job with earliest start 0 and deadline 3 lands at tick 1. This violates both feasibility (C3) and earliest feasible selection (C2), which requires tick 2.
- In `shard-rebalance-bug`, move two unpinned, ungrouped tenants of weight 1 from a draining shard with a move limit of 2. After the first move, the code wrongly excludes the empty group’s destination (C3). With one empty destination of capacity 10 it skips the second move (C4). Adding another empty destination of capacity 5 makes it choose that shard over one with 9 free units (C2).

Counting only accept/reject gives these matches out of 12 (`verdictMatches`). Cutoffs still earn no credit. This diagnostic preserves the original grades and decisions and cannot establish the reasoning behind a clause choice.

| Model | direct | double-neutral | prosecutor-judge |
| --- | ---: | ---: | ---: |
| Ember 1.1 | 12 | 12 | 12 |
| HY4.1 Flash | 5 | 7 | 6 |
| DeepSeek V4.1 Flash | 12 | 12 | 11 |
| Mistral 5 Nano | 12 | 11 | 11 |

### Key diagnostic findings

- The Prosecutor filed no cases on 17 completed first calls for valid modules. The Judge therefore had no false filings to overrule. Seven other first calls on valid modules reached the cap, including all six on HY4.1 Flash.
- On HY4.1 Flash, the candidate completed `mvcc-store-bug` where the control cut off, but lost `stream-join-ok` and `mvcc-store-ok` to cutoffs. On Mistral 5 Nano both two-call arms accepted `shard-rebalance-bug`.
- Single-call review tied the control on Ember and matched more registered labels on DeepSeek and Mistral. Every completed `double-neutral` failure retained its first draft’s verdict and clause. These separate runs do not show that a second pass reversed a correct draft.

## Limitations and offline reproduction

Each cell has one draw on a synthetic single-file module. The trial measures static review only. A future trial should accept every demonstrably violated clause or ask reviewers to identify a specific cause and check that the labels distinguish it.

Verify all 12 module fixtures against independent `node:vm` reference oracles, check rhetoric-stripping invariants, and reproduce `result.json` offline from the repository root:

```sh
node research/interventions/prosecutor-judge/check.mjs
node research/interventions/prosecutor-judge/analyze.mjs
```
