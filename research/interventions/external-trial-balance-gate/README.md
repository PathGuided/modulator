# Does decoupling double-entry trial-balance checks into a non-invasive external finish gate cure co-synthesis cutoffs and inline crashes?

**Hold on HY4.1 Flash, DeepSeek V4.1 Flash, and Mistral 5 Nano; retire conservation-only external gating on Ember 1.1.** Across 96 paired builds (`211` OpenRouter calls, **$0.279540**), decoupling synthesis (`Call 1: createEngine` only) from clean-room external verification (`Call 2: verifyTrialBalance(createEngine)` reading a non-mutating `inspect()` snapshot) eliminated both structural failure modes observed in [inline double-entry contracts](../double-entry-contracts/README.md): final length cutoffs fell from `12/32` to **`0/32`**, unexpected runtime exceptions fell from `4/8` on HY4.1 Flash to **`0/32`** across all four routes, and external trial-balance repairs produced **`+7` Turn-1 rescues with `0` repair spoils** (`22/32` final oracle passes versus `21/32` for `external-return-harness`). However, freeing Turn 1 from co-generating `runSelfTests` and specifying an explicit `inspect()` snapshot already lifted decoupled `build-smoke-only` to `23/32` (`7/8` on both DeepSeek and Mistral 5 Nano) at one-third to one-fifth the cost.

## Failure observed and prior evidence

In [`double-entry-contracts`](../double-entry-contracts/README.md) (`trials/stateful-engines`), every candidate build that cleared the trial-balance finish gate passed the 40-sequence oracle (`11/11` post-gate accuracy, `0` silent state-drift escapes versus `4/22` on smoke checks and `3/17` on extended return tests), and `meta/muse-ember-1.1` reached `8/8`. Yet overall candidate passes dropped from `21/32` to `15/32` because of two architectural coupling defects:

1. **Single-turn CoT co-synthesis exhaustion (`12/32` cutoffs):** Requiring `createEngine`, inline `assertTrialBalance()`, and a 10-scenario `runSelfTests` harness in one completion hit the 24,000-token limit on `6/8` DeepSeek V4.1 Flash builds and `6/8` Mistral 5 Nano builds.
2. **Invasive inline diagnostic aborts (`4/8` unexpected throws on HY4.1 Flash):** Wiring `assertTrialBalance()` directly into every public mutator left defective self-checks inside production methods, throwing on valid edge transitions during oracle grading.

In a disjoint 2-task calibration check (`crowdfund-matching` and `lending-vault`) prior to freezing [`trials/non-invasive-audit/plan.json`](trials/non-invasive-audit/plan.json), decoupled `build-smoke-only` passed `5/8` runs (`62.5%`) with `0` cutoffs across the four pinned endpoints.

## Borrowed mechanism: analogy versus evidence

We combine two operational principles as a decoupled runtime finish gate:

- **Double-entry trial balance ([Luca Pacioli, 1494, *Summa de arithmetica, Particularis de Computis et Scripturis*](https://archive.org/details/summadearithmeti00paci)):** Reconciling conserved totals against fresh sums of primary records (`cashAvailable + cashLocked === totalDeposited - totalWithdrawn`) and checking bidirectional index bijection (`forward.size === reverse.size`, every pointer reciprocated) detects 1-unit accounting drift without precomputing step-by-step expected return values.
- **Non-invasive diagnostic separation ([J.-L. Lions et al., 1996, *Ariane 5 Flight 501 Failure: Report by the Inquiry Board*, ESA](https://esamultimedia.esa.int/docs/esa-x-1819eng.pdf)):** Diagnostic instrumentation must not self-abort healthy primary flight/production paths. Keeping invariant checks strictly external via a read-only `inspect()` snapshot—and enforcing two host containment guards (ignoring verifiers that crash on trivial initialization, and retaining a smoke-healthy Turn-1 engine if a diagnostic repair breaks public smoke checks)—prevents faulty diagnostics from degrading production execution.

As in [CI shard conservation checks](../conservation-checks/README.md), conservation and index isomorphism remain necessary rather than sufficient conditions: an engine can satisfy every balance equation while still returning a wrong tie-break order. These analogies describe observable host-gate mechanics rather than internal model representations.

## What changes for the agent and what stays fixed

Across eight fresh stateful JavaScript engines in [`engines.mjs`](engines.mjs) (`maker-rebate-orderbook`, `dirty-page-buffer-pool`, `dag-credit-scheduler`, `fx-cross-escrow`, `shard-replica-placer`, `hardlink-quota-fs`, `lp-share-withdraw-pool`, `oncall-swap-roster`), every arm receives the exact same module specification (including a read-only `inspect()` snapshot contract), fenced JavaScript output format, `maxTokens: 24000`, `temperature: 0.2`, and independent Turn-1 `createEngine` synthesis call (`0` inline test harnesses in Call 1). Only the post-build finish gate differs:

- **`build-smoke-only` (decoupled baseline, 1–2 calls):** Host runs 3 basic public smoke and `inspect()` shape checks on Call 1's `createEngine`; Call 2 repairs `createEngine` once only if a smoke check fails.
- **`external-return-harness` (primary active control, 2–3 calls):** Call 2 synthesizes a clean-room external `verifyEngine(createEngine)` harness testing 15 multi-step black-box return-value scenarios from the spec alone (without seeing Call 1's code). Host checks trivial initialization first, then runs `verifyEngine` against Call 1's `createEngine`; Call 3 repairs `createEngine` once only if smoke or `verifyEngine` throws (falling back to Call 1 if Call 3 breaks public smoke while Call 1 was smoke-healthy).
- **`external-trial-balance` (primary candidate, 2–3 calls):** Identical clean-room 2–3 call schedule and Ariane-5 containment fallback, except Call 2 synthesizes an external `verifyEngine(createEngine)` that drives 30 seeded multi-step sequences (partial operations, resizes, cancellations, rollbacks, evictions) and checks Pacioli double-entry conservation and bidirectional index bijection via `engine.inspect()` after every step.

**Independent grading.** Final `createEngine` modules are graded offline against an independent 40-sequence conservation and adversarial stress oracle (`gradeOracle` in [`engines.mjs`](engines.mjs)), checking exact return values, expected error throws with atomic rollback, and `inspect()` ledger equivalence across ~1,000+ transitions per engine.

**Predicted gain and potential harm.** We predicted decoupling Call 1 would eliminate the `12/32` co-synthesis cutoffs, non-invasive `inspect()` separation would eliminate HY4.1 Flash's inline assertion crashes, and external trial-balance checks would outperform `external-return-harness` (registered rule: net valid `F→P` gains ≥ 2 across ≥ 2 tasks, losses ≤ 1, cost-per-pass ratio ≤ 1.35). The corresponding risk was that an unconditional 2–3 call external verifier triples token spend and can still miss conservation-preserving return mismatches or trigger noisy self-model false alarms.

## Prospective results (`trials/non-invasive-audit`)

The [frozen plan](trials/non-invasive-audit/plan.json) (`planHash`: `c20acb2a61ea8b540a3df9005fa9da746d693f1e6a75933054b5229893692d66`) ran 96 paired assignments across the four pinned OpenRouter routes (`$0.279540` total against a `$0.42` budget; [`observations.json`](trials/non-invasive-audit/observations.json), [`result.json`](trials/non-invasive-audit/result.json)).

| Model (`pin`) | `build-smoke-only` | `external-return-harness` | `external-trial-balance` | Primary Δ (`vs return`) | Turn-1 `→` Final (`rescues / spoils` on `TB`) | Cutoffs (`S / R / TB`) | Unexpected throws (`S / R / TB`) | Verdict |
| --- | ---: | ---: | ---: | :---: | :---: | :---: | :---: | :---: |
| `meta/muse-ember-1.1` (`meta`) | 5/8 ($0.0080) | **7/8** ($0.0253) | 6/8 ($0.0305) | +0 / −1 | `4/8 → 6/8` (`+2 / 0`) | `0 / 0 / 0` | `0 / 0 / 0` | **retire** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | **4/8** ($0.0041) | 2/8 ($0.0103) | 2/8 ($0.0109) | +1 / −1 | `1/8 → 2/8` (`+1 / 0`) | `0 / 0 / 0` | `0 / 1 / 0` | **hold** |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | **7/8** ($0.0168) | **7/8** ($0.0487) | **7/8** ($0.0559) | +0 / −0 | `5/8 → 7/8` (`+2 / 0`) | `0 / 0 / 0` | `0 / 0 / 0` | **hold** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | **7/8** ($0.0082) | 5/8 ($0.0280) | **7/8** ($0.0329) | +2 (`1 F→P, 1 C→P`) / −0 | `5/8 → 7/8` (`+2 / 0`) | `0 / 1 / 0` | `0 / 0 / 0` | **hold** |
| **Total (96 builds, $0.27954)** | **23/32** ($0.0371) | 21/32 ($0.1122) | **22/32** ($0.1303) | **+3 (`2 F→P`) / −2** | **`15/32 → 22/32` (`+7 / 0`)** | **`0 / 1 / 0`** | **`0 / 1 / 0`** | 3 hold, 1 retire |

### Key diagnostic findings

1. **Both architectural failure modes of inline co-synthesis were completely cured (`0/32` cutoffs, `0/32` unexpected throws, `0/32` repair spoils).** Splitting `createEngine` synthesis from invariant-harness synthesis eliminated the `12/32` 24,000-token cutoffs seen in `double-entry-contracts` (`0/32` cutoffs on `build-smoke-only` and `0/32` on `external-trial-balance`). Keeping trial-balance checks outside `createEngine` via read-only `inspect()` plus Ariane-5 containment eliminated HY4.1 Flash's inline assertion crashes (`0/8` unexpected throws on `external-trial-balance` vs `4/8` in `double-entry-contracts`, and `1/8` on `external-return-harness`). Across all 32 `external-trial-balance` runs, Call-3 repairs rescued **7 Turn-1 oracle failures** (`+2` on Ember, `+1` on HY4.1 Flash, `+2` on DeepSeek, `+2` on Mistral 5 Nano) and **spoiled zero Turn-1 passing builds (`0/15`)**, whereas `external-return-harness` spoiled two healthy Turn-1 builds (`1` on HY4.1 Flash, `1` on Mistral 5 Nano `dag-credit-scheduler`). The Ariane-5 smoke-containment fallback fired twice on `external-trial-balance` (`dirty-page-buffer-pool` on HY4.1 Flash and `dag-credit-scheduler` on DeepSeek), preserving Turn 1's smoke-healthy engine when a noisy repair broke basic smoke checks, and the trivial-init verifier check blocked 4 malformed/cutoff verifier scripts on Mistral 5 Nano from triggering false-alarm repairs.
2. **Decoupling Call 1 + specifying `inspect()` already lifted `build-smoke-only` to `7/8` on DeepSeek and Mistral 5 Nano at 3.3×–4.0× lower cost.** Once Turn 1 no longer had to co-synthesize `runSelfTests` and instead implemented a clean state representation with `inspect()`, `build-smoke-only` scored `7/8` on `deepseek/deepseek-v4.1-flash-1214` (`$0.0168` vs `$0.0559` on `external-trial-balance`) and `7/8` on `mistralai/mistral-5-nano` (`$0.0082` vs `$0.0329`). On Mistral 5 Nano, `external-trial-balance` outperformed `external-return-harness` (`7/8` vs `5/8`, −15.9% cost per pass), but because one of the two gains (`maker-rebate-orderbook`) recovered an independent Turn-1 cutoff (`C→P`) and only one (`dag-credit-scheduler`) was a valid `F→P` contrast, it fell one valid gain short of `minNetGains: 2` (`hold`).
3. **Conservation blind spots (`dag-credit-scheduler`) and common-mode spec misinterpretation (`fx-cross-escrow`).** On `meta/muse-ember-1.1`, both external arms improved over `build-smoke-only` (`5/8`), rescuing `oncall-swap-roster`; however, on `dag-credit-scheduler`, Ember's Turn-1 engine conserved credits and parent/child index reciprocity (passing `verifyTrialBalance` in 2 calls without repair) while returning a wrong scheduling order that black-box `external-return-harness` caught and repaired (`7/8` vs `6/8`, earning `retire` for conservation-only verification on Ember). Conversely, `fx-cross-escrow` failed with `inspect-mismatch` across all 12 model-arm cells (`0/12`): when the same model writes both the clean-room engine and the clean-room verifier from the same specification, shared interpretation errors pass self-verification unchallenged.

## Limitations and next steps

- **Independent Turn-1 draws across arms:** Running an independent Turn-1 `createEngine` call inside each arm isolated total per-job cost and avoided sharing mutable state across paired assignments, but introduced Turn-1 sampling variance (for example, HY4.1 Flash drew `2/8` Turn-1 passes in `build-smoke-only` versus `1/8` in each external arm, and Mistral 5 Nano drew `7/8` Turn-1 passes in `build-smoke-only` versus `5/8` in `external-trial-balance`).
- **Required `inspect()` contract:** Every benchmark specification defined an explicit read-only `inspect()` snapshot; real repositories rarely expose an accounting snapshot method until an adapter or getter is added.
- **Practical takeaway for Modulator:** Retain **Turn-1 build/verification decoupling** (never bundle complex stateful module synthesis and 10-scenario test harness synthesis into a single completion) and **Ariane-5 non-invasive containment** (keep heavy invariant harnesses external and never replace a smoke-passing build with a smoke-failing repair), while triggering multi-call external invariant audits selectively rather than unconditionally on every build.

## Reproduce offline

Run these commands from the repository root (no API keys or network calls required):

```sh
node research/interventions/external-trial-balance-gate/check.mjs
node research/interventions/external-trial-balance-gate/analyze.mjs
node research/trials/registry.mjs
```

`check.mjs` deterministically verifies all 8 reference engines against their 40-sequence conservation oracles, confirms every engine's silent-drift mutant passes public smoke checks while failing trial-balance conservation, and tests the `node:vm` Ariane-5 verifier containment harness (`verifierBroken` trivial-init detection and non-invasive isolation). `analyze.mjs` validates pinned OpenRouter provider receipts, Turn-1 rescue/spoil counts, paired contrasts, and `result.json` reproducibility against `plan.json` (`c20acb2a61ea8b540a3df9005fa9da746d693f1e6a75933054b5229893692d66`).
