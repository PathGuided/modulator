# Adversarial Prosecutor-Judge separation with rhetoric stripping in static review

**Hold on all four pinned routes.** Across 229 calls ($0.149880), asymmetric Prosecutor-Judge review achieved 6/6 exact bug attributions on Tencent HY4.1 Flash (rescuing two wrong-clause attributions and one cutoff from `double-neutral`) and recovered one second-pass spoilage error on Mistral 5 Nano (10/12 → 11/12), while tying 12/12 on Muse Ember 1.1. However, instructing an adversarial Prosecutor to prove unbreakability before abstaining triggered 24,000-token reasoning cutoffs on bug-free modules (6/6 valid tasks on HY4.1 Flash and 1/6 on DeepSeek V4.1 Flash), preventing any route from reaching the registered +2 net-gain threshold.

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

In the [registered plan](trials/dialectical-dry-trace/plan.json), every model reviews 12 self-contained multi-helper JavaScript modules (145–205 lines, 4–5 functions each) across six paired engineering domains (`cron-blackout`, `shard-rebalance`, `promo-stack`, `stream-join`, `quota-lease`, and `mvcc-store`). Each domain shares an identical 6-clause black-box contract (`C1`–`C6`): the `-bug` variant contains a cross-helper contract defect violating a single clause, while the `-ok` variant implements all six clauses validly using unconventional representations (free-window subtraction, cacheless matrix scans, index-isomorphic Hamilton tie-breaking, XOR stream bit-indexing, conservation-law slack scalars, and reverse version-log scans).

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

| Model | Arm | Passes / 12 | Bug (`6`) / OK (`6`) | False accept / False reject / Wrong clause | Cutoffs | Arm USD | USD / pass | vs `double-neutral` (`+valid / -loss`) | Decision |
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

### Key diagnostic findings

1. **Concrete counterexample construction acted as a self-falsifying proof-of-work on valid code, but caused search cutoffs on verbose reasoners.** Across all 17 completed `-ok` Prosecutor calls (`6` Ember, `5` DeepSeek, `6` Mistral Nano), the Prosecutor filed **zero** false-alarm briefs (`prosecutorFilingsOnOk = 0`): requiring concrete `args` plus a state trace forced Call 1 to falsify its own suspicions on unconventional `-ok` modules before filing. However, proving universal unbreakability drove Tencent HY4.1 Flash to the 24,000-token limit on all `6/6` valid `-ok` tasks (losing `stream-join-ok` and `mvcc-store-ok` where `double-neutral` finished) and caused one Call-1 cutoff on DeepSeek (`shard-rebalance-ok`), nearly doubling DeepSeek's two-call spend ($0.019172 vs $0.009789).
2. **Adversarial input targeting sharpened clause attribution on defective modules where neutral second-guessing drifted.** On HY4.1 Flash, `double-neutral` misattributed both `cron-blackout-bug` and `shard-rebalance-bug` to `C2` (selection priority) instead of `C3` (feasibility/anti-affinity) and cut off on `mvcc-store-bug`; `prosecutor-judge` passed all `6/6` defective tasks with exact clause attribution (reducing cost per pass by 20.3% vs `double-neutral`). On Mistral 5 Nano, `double-neutral` degraded 1-call `direct` (`12/12` → `10/12`) by misattributing `cron-blackout-bug` to `C2` and false-approving `shard-rebalance-bug` (where `relocateDrainingTenants` inserted `""` into `activeGroups`); `prosecutor-judge` recovered `cron-blackout-bug` (`11/12`), while both two-call arms missed `shard-rebalance-bug` (`C4` vs `C3` on DeepSeek; false accept on Nano).
3. **Single-call `direct` outperformed `double-neutral` on three routes.** On Ember, DeepSeek, and Mistral Nano, 1-call `direct` scored `12/12` at less than half the cost of either two-call policy, demonstrating that unconditional second-pass review can introduce over-verification spoilage when baseline accuracy is already high.

## Limitations and offline reproduction

Each route received one draw per module on 12 synthetic single-file modules (145–205 lines). Single-file tasks did not trigger enough baseline false approvals on Ember, DeepSeek, or Mistral Nano to create +2 headroom above 1-call `direct`, and HY4.1 Flash's 24,000-token cutoffs on valid code dominate its error budget. Results apply strictly to non-executing static review; whenever a disposable sandbox is available, executing the Prosecutor's JSON `args` directly in a runtime witness is strictly cheaper and eliminates mental dry-tracing.

Verify all 12 module fixtures against independent `node:vm` reference oracles, check rhetoric-stripping invariants, and reproduce `result.json` offline from the repository root:

```sh
node research/interventions/prosecutor-judge/check.mjs
node research/interventions/prosecutor-judge/analyze.mjs
```
