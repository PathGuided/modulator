# Can a Bounded Model Checking stopping rule (`BMC(k = 3)`) cure universal-proof reasoning loops in static code review?

**`DeepSeek V4.1` reached 12/12 correct verdicts while cutting cost per pass by 54.1% against `unbounded-direct` and 23.8% against `brief-verdict-nudge`, but all four routes landed on `hold` under the pre-registered 25.0% active-control cost gate.** Across 144 prospective calls ($0.065210 total), every model caught **100% of defective `-bug` modules across all three arms (`72/72` bug catches, zero false approvals, zero wrong-clause rejections)**, whereas **all seven 24,000-token cutoffs (`7/7`) occurred exclusively on valid non-standard `-ok` modules**. Explicit `BMC(k = 3)` stopping eliminated `DeepSeek V4.1`'s `-ok` cutoff (`11/12 → 12/12`, shrinking reasoning tokens by 61.0% vs `unbounded-direct` and 33.8% vs `brief-verdict-nudge`) and prevented `brief-verdict-nudge`'s false rejection on `Ember 1.1` (`11/12 → 12/12`). On `HY4.1 Flash` (`effort: low`), however, manually dry-tracing three concrete inputs inside hidden `<think>` tokens rescued two `-ok` cutoffs (`+2`) while triggering two new 24,000-token `-ok` cutoffs (`-2`, `10/12` across all three arms), demonstrating that unsteerable hidden CoT loops require API-level `reasoning.effort` modulation rather than prompt-level stopping rules. No model profile or runtime behavior changes follow from this trial.

## 1. Observed failure and evidence

Static code review without a disposable execution sandbox exhibits a stark **halting asymmetry** between falsification and universal verification:

- **Falsifying a defective (`-bug`) module is an existential search ($\exists x.\,\neg P(x)$)** that halts as soon as one concrete violating trace is found. Under `unbounded-direct` in [`trials/bmc-k3-stopping/observations.json`](trials/bmc-k3-stopping/observations.json), every route caught `6/6` bugs quickly (`130` mean output tokens on `Ember 1.1`, `151` on `Mistral 5 Nano`, `311` on `DeepSeek V4.1`, and `2,843` on `HY4.1 Flash`).
- **Approving a valid (`-ok`) module implemented with non-standard invariants** (circular head/tail buffers, timestamped LRU clocks, writer-barrier integer degrees, LIFO closure undo stacks) **triggers an unbounded universal proof search ($\forall x.\,P(x)$)**. Under `unbounded-direct`, mean output tokens on `-ok` tasks jumped by **`3.25×`** on `Ember 1.1` (`130 → 423`), **`3.50×`** on `Mistral 5 Nano` (`151 → 528`), **`3.65×`** on `HY4.1 Flash` (`2,843 → 10,376`, hitting 24,000-token cutoffs on `dependency-lock-ok` and `saga-compensator-ok`), and **`14.7×`** on `DeepSeek V4.1` (`311 → 4,577`, hitting a 24,000-token cutoff on `dependency-lock-ok`).

## 2. Mechanism: Bounded Model Checking vs. anytime stopping analogy

- **[Biere, Cimatti, Clarke & Zhu (1999), "Symbolic Model Checking without BDDs," *TACAS 1999*, LNCS 1579, 193–207](https://doi.org/10.1007/3-540-49059-0_14)** (Bounded Model Checking, `BMC(k)`) and **[Popper (1959), *The Logic of Scientific Discovery*](https://doi.org/10.4324/9780203994627)**: when exhaustive state-space traversal is intractable, `BMC(k)` replaces universal proof with depth-bounded counterexample search up to bound `k`, accepting absence of a counterexample within `k` transitions rather than failing to terminate. In [`check.mjs`](check.mjs), 2,100 `node:vm` executions against independent reference oracles ([`oracles.mjs`](oracles.mjs)) verify that every `-bug` task admits short (`<=3`-step) in-domain counterexamples while every `-ok` task is behaviorally equivalent to the reference specification.
- **[Zilberstein (1996), "Using Anytime Algorithms in Intelligent Systems," *AI Magazine*, 17(3), 73–83](https://doi.org/10.1609/aimag.v17i3.1232)** (anytime stopping rules): treating an LLM's internal reasoning chain as an anytime verifier is an **analogy**, because user-prompt instructions cannot directly preempt hidden RL-trained `<think>` budgets once token generation begins—an architectural boundary exposed directly by `HY4.1 Flash` vs `DeepSeek V4.1` in this trial.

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
- **CoT trace-simulation overhead on unsteerable `<think>` routes**: On `HY4.1 Flash` (`effort: low`) and `Mistral 5 Nano` (`effort: minimal`), explicitly asking for `3` concrete input checks increased `-ok` reasoning tokens (`10,376 → 15,784` on `HY4.1 Flash`; `528 → 982` on `Mistral 5 Nano`) because the model simulated full multi-operation traces in text before stopping.
- **Generic brevity false-rejection hazard**: Under `brief-verdict-nudge`, `Ember 1.1` falsely rejected `dependency-lock-ok` (`12/12 → 11/12`), whereas `bmc-k3-falsifier`'s concrete-counterexample requirement preserved `12/12`.

| Model (pinned provider) | `unbounded` passes (cutoffs) | `brief-nudge` passes (cutoffs) | `bmc-k3` passes (cutoffs) | `-ok` / `-bug` mean out tokens (`unbounded` → `bmc-k3`) | Cost / pass (`unbounded` / `nudge` → `bmc-k3`) | Saved vs `unbounded` / `nudge` | Verdict |
| --- | :---: | :---: | :---: | :---: | --- | ---: | :---: |
| Ember 1.1 (`meta`) | 12/12 (0C) | 11/12 (0C) | **12/12 (0C)** | 423/130 → 432/153 | $0.000184 / $0.000185 → $0.000190 | −3.5% / −2.8% | `hold` |
| HY4.1 Flash (`tencent/fp8`) | 10/12 (2C) | 10/12 (2C) | 10/12 (2C) | 10376/2843 → 15784/1486 | $0.001182 / $0.001102 → $0.001530 | −29.4% / −38.8% | `hold` |
| DeepSeek V4.1 (`pareto-inference/fp8`) | 11/12 (1C) | 12/12 (0C) | **12/12 (0C)** | 4577/311 → **1707/227** | $0.000683 / $0.000411 → **$0.000313** | **+54.1% / +23.8%** | `hold` |
| Mistral 5 Nano (`mistral/contributor`) | 12/12 (0C) | 12/12 (0C) | 12/12 (0C) | 528/151 → 982/208 | $0.000108 / $0.000110 → $0.000144 | −33.8% / −31.4% | `hold` |

Total charges across all 48 calls per arm were **$0.022837** (`unbounded-direct`, 45/48 passes, 3 cutoffs), **$0.019306** (`brief-verdict-nudge`, 45/48 passes, 2 cutoffs, 1 false reject), and **$0.023067** (`bmc-k3-falsifier`, **46/48 passes**, 2 cutoffs, 0 false rejects, 0 false accepts, 0 invalid replies across all 144 calls).

### Why each route landed on its verdict

- **`deepseek/deepseek-v4.1-flash-1214` (`hold` — narrow active-control miss)**: Cured `unbounded-direct`'s 24,000-token cutoff on `dependency-lock-ok` (`24,000 C → 6,445 P`, vs `11,721 P` under `brief-verdict-nudge`), achieved `12/12` with `0` false accepts, cut cost per pass by **54.1% vs `unbounded-direct`**, and cut cost per pass by **23.8% vs `brief-verdict-nudge`**—stopping `1.2` percentage points short of the pre-registered `25.0%` savings threshold over the active control.
- **`tencent/hy4.1-flash` (`hold`)**: Rescued both of `unbounded-direct`'s `-ok` cutoffs (`dependency-lock-ok`: `24,000 C → 12,631 P`; `saga-compensator-ok`: `24,000 C → 6,582 P`) and halved `-bug` reasoning tokens (`2,843 → 1,486`), but hit two new 24,000-token cutoffs while simulating `ttl-lru-cache-ok` and `tiered-commission-ok` (`10/12` net, `+2/-2`). Compare [call-site subcontract audit](../callsite-subcontract-audit/README.md), where switching `HY4.1 Flash` to API-level `effort: none` with a visible `<=250`-word hunk walkthrough reached `12/12` at `$0.000148/pass` (`~10×` cheaper).
- **`meta/muse-ember-1.1` (`hold`)**: Matched `unbounded-direct` at `12/12` (`$0.000184 → $0.000190/pass`) and beat `brief-verdict-nudge` by `+1` pass (`12/12` vs `11/12`, rescuing `dependency-lock-ok`), below the `+2` net-gain gate.
- **`mistralai/mistral-5-nano` (`hold`)**: All three arms scored `12/12` with zero cutoffs; `unbounded-direct` already halted in `339` mean output tokens (`$0.000108/pass`), so running `3` explicit boundary checks added `3,066` extra reasoning tokens across the 12 tasks.

## 5. Limitations and offline reproduction

Tasks were single-file 4-to-5-helper modules (`105–185` lines) with six-clause behavioral specifications and `repeats: 1` (144 total calls). Replicating `bmc-k3-falsifier` vs `brief-verdict-nudge` on `DeepSeek V4.1` at `repeats >= 2` is needed to confirm whether its ~24% active-control cost-per-pass advantage holds stably enough for route-specific promotion.

Run these offline checks from the repository root:

```sh
node research/interventions/bounded-falsification-budget/check.mjs
node research/interventions/bounded-falsification-budget/analyze.mjs
node research/trials/registry.mjs
```
