# Can a Bounded Model Checking stopping rule (`BMC(k = 3)`) cure universal-proof reasoning loops in static code review?

**All four routes stayed on hold.** DeepSeek matched 12/12 labels with bounded checks and saved 54.1% per pass against direct review and 23.8% against the brevity prompt. The active-control saving missed the registered 25% threshold. Across 144 calls ($0.065210), all 72 bug verdicts matched their labels and all seven cutoffs occurred on `-ok` tasks. No runtime changes follow.

## How an ambiguous lock rule affects the result

In the [lock specification](fixtures.mjs), let A and B hold a shared lock, then queue A for an upgrade. If A requests a shared lock again, C1 calls for both `already_held` and `already_queued`. The [oracle](oracles.mjs) and the `-ok` implementation check ownership first, as [check.mjs](check.mjs) demonstrates. Ember’s only rejection of an `-ok` task cited C1 on `dependency-lock-ok`. The label counts that as an error, but the wording leaves room for another interpretation.

[Replaying the observations](analyze.mjs) without both lock tasks gives DeepSeek 10/10 on every arm. Cost per pass is $0.000184 for direct review, $0.000206 for brevity and $0.000204 for bounded checks. Using unrounded costs, bounded checks save only 0.85% against brevity and cost more than direct review. Ember also scores 10/10 across all arms. This is a sensitivity check. The registered scores and decisions below retain every task.

## 1. Observed failure and evidence

Static code review without a disposable execution sandbox exhibits a stark **halting asymmetry** between falsification and universal verification:

- **Falsifying a defective (`-bug`) module is an existential search ($\exists x.\,\neg P(x)$)** that halts as soon as one concrete violating trace is found. Under `unbounded-direct` in [`trials/bmc-k3-stopping/observations.json`](trials/bmc-k3-stopping/observations.json), every route caught `6/6` bugs quickly (`130` mean output tokens on `Ember 1.1`, `151` on `Mistral 5 Nano`, `311` on `DeepSeek V4.1`, and `2,843` on `HY4.1 Flash`).
- Under `unbounded-direct`, mean output tokens on `-ok` tasks relative to `-bug` tasks rose 3.25× on Ember, 3.50× on Mistral, 3.65× on HY and 14.7× on DeepSeek. An extended search for proof is one possible explanation. Token counts alone cannot reveal the reasoning process.

## 2. Mechanism: Bounded Model Checking vs. anytime stopping analogy

- [Biere et al. (1999)](https://doi.org/10.1007/3-540-49059-0_14) and [Popper (1959)](https://doi.org/10.4324/9780203994627) motivate looking for counterexamples. The prompt limits the number of input vectors to three. Each vector may contain many operations. The 2,100 randomized comparisons in [check.mjs](check.mjs) check sampled behavior against [reference oracles](oracles.mjs).
- [Zilberstein (1996)](https://doi.org/10.1609/aimag.v17i3.1232) inspired the stopping rule. Whether the models followed it internally remains unknown.

## 3. What changes for the agent, and what stays fixed

All three single-call arms inspect the exact same six-clause behavioral specification (`C1`..`C6`) and 4-to-5-helper JavaScript module (`105–185` lines) and emit `{"verdict": "accept"|"reject", "clause": "C1"|..|"C6"|null}`:

1. **`unbounded-direct`**: Standard specification-versus-code review prompt.
2. **`brief-verdict-nudge` (primary conciseness active control)**: Appends *"Keep your analysis concise and avoid unnecessary repetition before returning the JSON verdict"*, testing whether generic brevity phrasing suffices to stop universal-proof loops.
3. **`bmc-k3-falsifier` (treatment)**: Instructs the reviewer to operate strictly as a depth-bounded falsifier (`BMC(k = 3)`): select at most `k = 3` highest-risk cross-helper transition boundaries, test `1` concrete in-domain input vector against each, require a concrete violating vector to reject, and **stop searching immediately with `"accept"` (`"clause": null`) if none of the 3 checks violates a clause**, without attempting an exhaustive universal proof.

Pinned OpenRouter providers (`meta`, `tencent/fp8`, `pareto-inference/fp8`, `mistral/contributor`), standard pinned reasoning effort (`minimal` for Meta and Mistral, `low` for Tencent and DeepSeek), temperature (`0.2`), and `max_tokens` (`24000`) stay fixed across all arms.

## 4. Predictions, potential harms, and paired results

The [frozen plan](trials/bmc-k3-stopping/plan.json) (`planHash` `f76322f58bdcf6c0e3ca585865274f5d74088ce826b05a0997e500d5b8960dce`) tested 12 tasks across six domains (`ring-buffer`, `dependency-lock`, `tiered-commission`, `ttl-lru-cache`, `window-aggregator`, `saga-compensator`), strictly disjoint from prior review studies and scratch traffic-shaper calibration. Advancement required `>=10/12` passes, `0` cutoffs, non-increasing false approvals (`falseAccepts <= min(unbounded-direct, brief-verdict-nudge)`), `<=1` loss against each control, and beating **both** `unbounded-direct` and `brief-verdict-nudge` either by `>=2` net pass gains (non-increasing cost/pass) or by `>=25%` cost-per-pass savings with non-inferior passes.

Potential harms and observed trade-offs:
- **Missed deep bugs (`falseAccepts`)**: Stopping after `k = 3` boundary checks risks approving bugs that only manifest on rare multi-step sequences. Across this 12-task suite, **zero false approvals (`0/24`)** occurred under `bmc-k3-falsifier` (and `-bug` mean output tokens dropped on both `low`-effort routes: `2,843 → 1,486` on `HY4.1 Flash`, `311 → 227` on `DeepSeek V4.1`).
- **Output length**. Mean `-ok` output rose from 10,376 to 15,784 tokens on HY and from 528 to 982 on Mistral. Simulating the requested traces could explain the increase.
- **Disputed rejection**. Ember rejected `dependency-lock-ok` only under the brevity prompt. See the C1 ambiguity above.

| Model (pinned provider) | `unbounded` passes (cutoffs) | `brief-nudge` passes (cutoffs) | `bmc-k3` passes (cutoffs) | `-ok` / `-bug` mean out tokens (`unbounded` → `bmc-k3`) | Cost / pass (`unbounded` / `nudge` → `bmc-k3`) | Saved vs `unbounded` / `nudge` | Verdict |
| --- | :---: | :---: | :---: | :---: | --- | ---: | :---: |
| Ember 1.1 (`meta`) | 12/12 (0C) | 11/12 (0C) | **12/12 (0C)** | 423/130 → 432/153 | $0.000184 / $0.000185 → $0.000190 | −3.5% / −2.8% | `hold` |
| HY4.1 Flash (`tencent/fp8`) | 10/12 (2C) | 10/12 (2C) | 10/12 (2C) | 10376/2843 → 15784/1486 | $0.001182 / $0.001102 → $0.001530 | −29.4% / −38.8% | `hold` |
| DeepSeek V4.1 (`pareto-inference/fp8`) | 11/12 (1C) | 12/12 (0C) | **12/12 (0C)** | 4577/311 → **1707/227** | $0.000683 / $0.000411 → **$0.000313** | **+54.1% / +23.8%** | `hold` |
| Mistral 5 Nano (`mistral/contributor`) | 12/12 (0C) | 12/12 (0C) | 12/12 (0C) | 528/151 → 982/208 | $0.000108 / $0.000110 → $0.000144 | −33.8% / −31.4% | `hold` |

Total charges across all 48 calls per arm were **$0.022837** (`unbounded-direct`, 45/48 passes, 3 cutoffs), **$0.019306** (`brief-verdict-nudge`, 45/48 passes, 2 cutoffs, 1 false reject), and **$0.023067** (`bmc-k3-falsifier`, **46/48 passes**, 2 cutoffs, 0 false rejects, 0 false accepts, 0 invalid replies across all 144 calls).

### Why each route landed on its verdict

- **`deepseek/deepseek-v4.1-flash-1214` (`hold` — narrow active-control miss)**: Cured `unbounded-direct`'s 24,000-token cutoff on `dependency-lock-ok` (`24,000 C → 6,445 P`, vs `11,721 P` under `brief-verdict-nudge`), achieved `12/12` with `0` false accepts, cut cost per pass by **54.1% vs `unbounded-direct`**, and cut cost per pass by **23.8% vs `brief-verdict-nudge`**—stopping `1.2` percentage points short of the pre-registered `25.0%` savings threshold over the active control.
- **`tencent/hy4.1-flash` (`hold`)**. The bounded arm finished both direct-review cutoffs (`dependency-lock-ok` and `saga-compensator-ok`) but reached the limit on `ttl-lru-cache-ok` and `tiered-commission-ok`. Both arms matched 10/12 labels. The [call-site trial](../callsite-subcontract-audit/README.md) used different tasks and prompts, so it cannot isolate the effect of changing reasoning effort.
- **`meta/muse-ember-1.1` (`hold`)**. Bounded checks matched direct review at 12/12 and gained one disputed pass over brevity, below the two-pass threshold.
- **`mistralai/mistral-5-nano` (`hold`)**: All three arms scored `12/12` with zero cutoffs; `unbounded-direct` already halted in `339` mean output tokens (`$0.000108/pass`), so running `3` explicit boundary checks added `3,066` extra reasoning tokens across the 12 tasks.

## 5. Limitations and offline reproduction

Tasks were single-file 4-to-5-helper modules (`105–185` lines) with six-clause behavioral specifications and `repeats: 1` (144 total calls). Replicating `bmc-k3-falsifier` vs `brief-verdict-nudge` on `DeepSeek V4.1` at `repeats >= 2` is needed to confirm whether its ~24% active-control cost-per-pass advantage holds stably enough for route-specific promotion.

Run these offline checks from the repository root:

```sh
node research/interventions/bounded-falsification-budget/check.mjs
node research/interventions/bounded-falsification-budget/analyze.mjs
node research/trials/registry.mjs
```
