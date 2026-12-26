# External trial-balance checks for stateful engines

**Hold on HY4.1 Flash, DeepSeek V4.1 Flash and Mistral 5 Nano. Retire on Ember 1.1.** Across 96 builds (211 calls, $0.279540), the external trial-balance arm recorded 22/32 passes, compared with 21/32 for external return checks and 23/32 for smoke checks alone.

**Grading correction.** In the original `fx-cross-escrow` oracle, an unfunded operation on a new currency could add a zero balance to `inspect()` even though the operation threw. This violated the atomic rollback contract. For example, a rejected transfer on a fresh engine could add JPY to the snapshot. The current oracle checks funds first. All 12 original FX rows recorded `inspect-mismatch`. The observations lack candidate code and cannot establish which builds would pass after correction.

The table and registered decisions retain the original grades. Excluding FX as a sensitivity check gives **22/28 trial balance, 21/28 return checks and 23/28 smoke**. All arms lost one failure per model, so the paired pass differences are unchanged. Costs below include FX.

## Failure observed and prior evidence

In [`double-entry-contracts`](../double-entry-contracts/README.md) (`trials/stateful-engines`), every candidate build that cleared the trial-balance finish gate passed the 40-sequence oracle (`11/11` post-gate accuracy, `0` silent state-drift escapes versus `4/22` on smoke checks and `3/17` on extended return tests), and `meta/muse-ember-1.1` reached `8/8`. Yet overall candidate passes dropped from `21/32` to `15/32` because of two architectural coupling defects:

1. **Single-turn CoT co-synthesis exhaustion (`12/32` cutoffs):** Requiring `createEngine`, inline `assertTrialBalance()`, and a 10-scenario `runSelfTests` harness in one completion hit the 24,000-token limit on `6/8` DeepSeek V4.1 Flash builds and `6/8` Mistral 5 Nano builds.
2. **Invasive inline diagnostic aborts (`4/8` unexpected throws on HY4.1 Flash):** Wiring `assertTrialBalance()` directly into every public mutator left defective self-checks inside production methods, throwing on valid edge transitions during oracle grading.

In a disjoint 2-task calibration check (`crowdfund-matching` and `lending-vault`) prior to freezing [`trials/non-invasive-audit/plan.json`](trials/non-invasive-audit/plan.json), decoupled `build-smoke-only` passed `5/8` runs (`62.5%`) with `0` cutoffs across the four pinned endpoints.

## Borrowed mechanism: analogy versus evidence

We combine two operational principles as a decoupled runtime finish gate:

- **Double-entry trial balance ([Luca Pacioli, 1494, *Summa de arithmetica, Particularis de Computis et Scripturis*](https://archive.org/details/summadearithmeti00paci)):** Reconciling conserved totals against fresh sums of primary records (`cashAvailable + cashLocked === totalDeposited - totalWithdrawn`) and checking bidirectional index bijection (`forward.size === reverse.size`, every pointer reciprocated) detects 1-unit accounting drift without precomputing step-by-step expected return values.
- **Non-invasive diagnostic separation ([J.-L. Lions et al., 1996, *Ariane 5 Flight 501 Failure: Report by the Inquiry Board*, ESA](https://esamultimedia.esa.int/docs/esa-x-1819eng.pdf)):** Diagnostic instrumentation must not self-abort healthy primary flight/production paths. Keeping invariant checks strictly external via a read-only `inspect()` snapshot—and retaining a smoke-passing build when its repair fails smoke checks—limits the effect of faulty diagnostics.

As in [CI shard conservation checks](../conservation-checks/README.md), conservation and index isomorphism remain necessary rather than sufficient conditions: an engine can satisfy every balance equation while still returning a wrong tie-break order. These analogies describe observable host-gate mechanics rather than internal model representations.

## What changes for the agent and what stays fixed

Across eight fresh stateful JavaScript engines in [`engines.mjs`](engines.mjs) (`maker-rebate-orderbook`, `dirty-page-buffer-pool`, `dag-credit-scheduler`, `fx-cross-escrow`, `shard-replica-placer`, `hardlink-quota-fs`, `lp-share-withdraw-pool`, `oncall-swap-roster`), every arm receives the exact same module specification (including a read-only `inspect()` snapshot contract), fenced JavaScript output format, `maxTokens: 24000`, `temperature: 0.2`, and independent Turn-1 `createEngine` synthesis call (`0` inline test harnesses in Call 1). Only the post-build finish gate differs:

- **`build-smoke-only` (baseline)** runs public smoke checks on the first build and requests one repair if they fail.
- **`external-return-harness` (active control)** asks a second call to write `verifyEngine(createEngine)` from the specification alone, testing 12 multi-step scenarios through public methods without calling `inspect()`.
- **`external-trial-balance` (candidate)** uses the same schedule and requests 12 multi-step sequences with conservation and index checks via `inspect()` after each step, including rollback checks for rejected calls.

Both external arms allow one repair after a smoke or audit failure. The host ignores verifiers that fail to load or define the entry point. An exception while running the verifier counts as an audit failure. If a repair fails smoke checks and the original passed them, the host retains the original.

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

1. **Final grades and token limits.** The trial-balance arm recorded zero final cutoff marks and zero unexpected throws in 32 builds. The earlier inline study recorded 12/32 cutoffs on different tasks. In this trial, four Mistral verifier calls and one DeepSeek repair in the trial-balance arm still reached 24,000 output tokens. All four verifiers were marked broken. Smoke fallback kept the original build twice, on HY4.1 Flash’s buffer pool and DeepSeek’s scheduler.
2. **Repairs and cost.** Trial-balance builds went from 15 to 22 passes with seven rescues and zero spoils. Return checks spoiled two first-turn passes. Across routes the trial-balance arm cost 2.65–4.04 times as much as smoke alone. On Mistral, one of its two gains over return checks recovered a cutoff. Only one counted as a valid failure-to-pass gain, short of the two required to advance.
3. **Independent builds limit diagnosis.** On Ember’s `dag-credit-scheduler`, the return arm passed after repair and the trial-balance arm recorded a return mismatch without repair. The arms tested different generated engines. The log identifies neither the precise mismatch nor whether both harnesses would catch it on the same engine.

## Limitations and next steps

- **Independent Turn-1 draws across arms:** Running an independent Turn-1 `createEngine` call inside each arm isolated total per-job cost and avoided sharing mutable state across paired assignments, but introduced Turn-1 sampling variance (for example, HY4.1 Flash drew `2/8` Turn-1 passes in `build-smoke-only` versus `1/8` in each external arm, and Mistral 5 Nano drew `7/8` Turn-1 passes in `build-smoke-only` versus `5/8` in `external-trial-balance`).
- **Required `inspect()` contract:** Every benchmark specification defined an explicit read-only `inspect()` snapshot; real repositories rarely expose an accounting snapshot method until an adapter or getter is added.
- **Next comparison.** Test both verifiers on the same initial builds and regrade FX with the corrected oracle before drawing conclusions about that task.

## Reproduce offline

Run these commands from the repository root (no API keys or network calls required):

```sh
node research/interventions/external-trial-balance-gate/check.mjs
node research/interventions/external-trial-balance-gate/analyze.mjs
node research/trials/registry.mjs
```

`check.mjs` exercises the eight reference engines, drift mutants, FX rollback and verifier handling. `analyze.mjs` checks the recorded calls and reproduces the result from the frozen plan and observations. It does not regrade generated code.
