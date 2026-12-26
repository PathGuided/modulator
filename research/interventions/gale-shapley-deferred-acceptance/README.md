# Gale-Shapley-Roth Many-to-One Deferred Acceptance Matching

## 1. Observed Failure & Evidence

When synthesizing two-sided preference and capacity matching engines—such as medical residency headcount matching, on-call shift assignment, university course-waitlist clearing, GPU pod-to-node slot placement, PR reviewer triage, clinical trial cohort enrollment, organ donor allocation, and conference paper-to-area-chair matching—unguided models and generic stability reminders exhibit four distinct failures:

1. **Greedy 1-Pass / Global-Score Locking (`blocking_pair_instability`):** Locking early high-choice matches without tentative engagement and eviction leaves blocking pairs $(p, r)$ where Proposer $p$ strictly prefers Receptor $r$ over $p$'s outcome and $r$ strictly prefers $p$ over a currently held assignee.
2. **Many-to-One Worst-Incumbent Misidentification:** When `quota > 1`, evicting the most recently added assignee instead of scanning `held[r]` for `argmax` worst receptor rank corrupts multi-hop displacement cascades.
3. **Receptor-Proposing Polarity Inversion (`non_proposer_optimal_equilibrium`):** Having receptors propose to proposers yields the receptor-optimal stable matching rather than the required proposer-optimal equilibrium on multi-equilibrium preference cycles.
4. **Asymmetric Individual-Rationality & Roster Leaks (`individual_rationality_or_eligibility`, `quota_or_schema_violation`):** Retaining `(p, r)` when $p$ ranked $r$ but $r$ excluded $p$ (conflict-of-interest, visa/clearance/ischemia gate), or emitting unsorted receptor rosters.

In a strictly disjoint 2-task calibration (`cal-gs-judicial-clerkships`, `cal-gs-maritime-berths`), `direct` scored `4/6` (`66.7%`, `0` cutoffs) and prose `matching-stability-advice` scored `3/6` (`50.0%`, `0` cutoffs), with `deepseek/deepseek-v4.1-flash-1214` failing worst-incumbent eviction on multi-berth `T1` (`berthCount = 2`).

## 2. Theoretical Concept & Source

- **Deferred Acceptance & Blocking-Pair Stability:** David Gale & Lloyd S. Shapley (1962), [*College Admissions and the Stability of Marriage*](https://doi.org/10.2307/2312726), *American Mathematical Monthly* 69(1):9–15. Proposer-proposing tentative engagement with displacement terminates in at most $|P| \cdot |R|$ proposals at the unique proposer-optimal stable fixed point.
- **Many-to-One Responsive Quotas & Individual Rationality:** Alvin E. Roth (1984), [*The Evolution of the Labor Market for Medical Interns and Residents: A Case Study in Game Theory*](https://doi.org/10.1086/261272), *Journal of Political Economy* 92(6):991–1016. Under responsive receptor quotas (`quota >= 1`) and symmetric pre-pruning of individually irrational pairs, evicting the single lowest-ranked held assignee (`argmax` rank index) preserves lattice convergence and proposer optimality.
- **Analogy vs. Evidence:** Deferred Acceptance guarantees stability mathematically under responsive single-unit preferences; whether explicit mutual-IR pre-indexing and `argmax` worst-incumbent displacement guidance improves single-turn LLM synthesis over a matched stability reminder is tested prospectively in `trials/blocking-pair-free-quota-matching/`.

## 3. Exact Runtime Change & Controls

All three arms execute as single-call JavaScript synthesis (`temperature = 0.2`, `maxTokens = 32000`, `allow_fallbacks: false`) across the three lower-cost pinned OpenRouter endpoints (`tencent/hy4.1-flash` at `effort = none`, `deepseek/deepseek-v4.1-flash-1214` at `effort = none`, and `mistralai/mistral-5-nano` at mandatory `effort = minimal`). Task specifications, signatures, and the single-realm `node:vm` 4-stage game-theoretic axiom verifier (`timeout = 500ms`) stay fixed:

- `direct`: Declarative matching specification and exported function signature only (zero algorithm-name spoilers).
- `matching-stability-advice` (`primary[0]` matched-attention control): Appends *"Ensure the matching respects mutual eligibility, capacity quotas, deterministic tie-breaking, and stability so no proposer and receptor both prefer each other over their current outcome."*
- `deferred-acceptance-eviction-loop` (`primary[1]` treatment): Prescribes (1) pre-computing `receptorRank[r.id]: Map<ProposerId, IntegerRank>` over mutually eligible proposers under `r`'s strict tie-broken comparator and filtering/deduplicating `cleanPrefs[p.id]`, (2) a proposer-proposing `freeQueue` loop evicting `worstIdx = argmax_i receptorRank[rid].get(cur[i])` whenever an incoming proposer outranks `cur[worstIdx]`, and (3) canonical sorted roster assembly.

## 4. Prediction & Harm Regimes

- **Prediction:** `deferred-acceptance-eviction-loop` will eliminate blocking-pair and worst-incumbent errors on non-reasoning workhorse endpoints (`effort = none`) at equal or lower cost per pass.
- **Predicted & Observed Harm Regimes:**
  1. *Market-design reversal regime ("Couples Problem"):* In matching markets with **complementarities or atomic multi-seat bundles** (Roth & Peranson 1999, *AER*, where a linked couple demands two coordinated slots simultaneously), stable matchings need not exist and standard Deferred Acceptance can cycle indefinitely.
  2. *Observed JS container-syntax hazard on already-ceiling reasoning routes:* On `mistralai/mistral-5-nano` (which solved `10/10` natively on `direct`), combining `new Map(...)` in step 1 with bracket-postfix pseudocode `nextCursor[pid]++` in step 2 induced literal `nextCursor.get(pid)++` `SyntaxError`s on `4/10` tasks.

## Trial Results: `blocking-pair-free-quota-matching`

Frozen plan hash: `d7fb6b4c0176617455804a72c795f5271064fae377131353e0ef86bc4418fdc0` (`90` cells = `3` models $\times$ `3` arms $\times$ `10` tasks $\times$ `1` repeat; total spend **`$0.027673`** vs `$0.14` budget; `0` cutoffs, `0` invalid outputs).

### Per-Model Paired Outcomes

| Model (Pinned Route) | `direct` | `matching-stability-advice` (`primary[0]`) | `deferred-acceptance-eviction-loop` (`primary[1]`) | Valid `F->P` Gains / Losses vs `primary[0]` | Valid `F->P` Gains / Losses vs `direct` | Cost / Pass Ratio vs `primary[0]` | Verdict |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` (`tencent/fp8`, `effort=none`) | `4/10` (`$0.00185`) | `7/10` (`$0.00187`) | **`9/10`** (`$0.00199`) | **`+3 / -1` (`net +2`)** | **`+6 / -1` (`net +5`)** | **`0.83x`** (`0.48x` vs direct) | **`advance`** |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`, `effort=none`) | `5/10` (`$0.00301`) | `6/10` (`$0.00307`) | **`10/10`** (`$0.00349`) | **`+4 / -0` (`net +4`)** | **`+5 / -0` (`net +5`)** | **`0.68x`** (`0.58x` vs direct) | **`advance`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`, `effort=minimal`) | **`10/10`** (`$0.00498`) | `8/10` (`$0.00371`) | `6/10` (`$0.00371`) | `+2 / -4` (`net -2`) | `+0 / -4` (`net -4`) | `1.33x` (`1.24x` vs direct) | **`retire`** |
| **Pooled (`30` pairs/arm)** | **`19/30` (`63.3%`)** | **`21/30` (`70.0%`)** | **`25/30` (`83.3%`)** | **`+9 / -5` (`net +4`)** | **`+11 / -5` (`net +6`)** | — | **`2 advance, 1 retire`** |

### Failure-Mode & Token Breakdown

| Model | Arm | Blocking-Pair Instability | Non-Proposer-Optimal Equilibrium | Eligibility / IR | Quota / Roster Order | Runtime / Syntax Error | Reasoning Tokens |
| --- | --- | :---: | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` | `direct` / `advice` / `da` | `0` / `1` / **`0`** | `0` / `1` / `1` | `0` / `0` / **`0`** | `2` / `1` / **`0`** | `4` / `0` / **`0`** | `0` / `0` / `0` |
| `deepseek/deepseek-v4.1-flash-1214` | `direct` / `advice` / `da` | `1` / `2` / **`0`** | `1` / `1` / **`0`** | `0` / `0` / **`0`** | `1` / `1` / **`0`** | `2` / `0` / **`0`** | `0` / `0` / `0` |
| `mistralai/mistral-5-nano` | `direct` / `advice` / `da` | `0` / `0` / `0` | `0` / `0` / `0` | `0` / `1` / `0` | `0` / `0` / `0` | `0` / `1` / **`4`** | `31,098` / `21,073` / `17,267` |

### Key Scientific Insights

1. **`19/20` (`95.0%`) Combined Accuracy & Two `ADVANCE` Verdicts on Non-Reasoning Routes (`HY4.1 Flash` & `DeepSeek V4.1`):** With `effort = none`, `HY4.1 Flash` (`4/10` direct, `7/10` advice) and `DeepSeek V4.1` (`5/10` direct, `6/10` advice) suffered blocking pairs, receptor-optimal polarity inversions, unsorted rosters, and ad-hoc eviction bugs. Explicit mutual-IR rank pre-indexing plus the `argmax` worst-incumbent loop raised `DeepSeek V4.1` to **`10/10` (`0.68x` cost/pass vs advice, `0.58x` vs direct)** and `HY4.1 Flash` to **`9/10` (`0.83x` cost/pass vs advice, `0.48x` vs direct)**, reducing blocking-pair and roster/quota errors to **`0/20`**.
2. **Pseudocode-to-`Map` Postfix L-Value Hazard on `Mistral 5 Nano` (`10/10 -> 6/10`, `retire`):** `Mistral 5 Nano` (`effort = minimal`) already derived Gale-Shapley in CoT on `direct` (`10/10`). Under `deferred-acceptance-eviction-loop`, it scored `0` algorithmic/stability errors across all 10 tasks, but represented `nextCursor` as a JS `Map` and translated the rule's `nextCursor[pid]++` shorthand into `nextCursor.get(pid)++` (`SyntaxError: Invalid left-hand side expression in postfix operation` on `4/10` tasks). When deploying this rule on routes that prefer `Map` over plain objects, write explicit `Map.get`/`Map.set` cursor increments rather than `obj[k]++`.

## Limitations

- Evaluates single-unit proposer demand with responsive integer receptor capacities ($|P|, |R| \le 25$ per test vector); does not cover matching with contracts, indifferences without strict tie-breakers (Erdil & Ergin 2008), or multi-seat couple bundles.
- After the trial, the grader began evaluating submissions separately so a top-level return cannot skip the checks. The saved observations contain grades without submission source. The analysis reproduces the original scorecard, but the submissions could not be regraded.

## Offline Reproduction

```bash
node research/interventions/gale-shapley-deferred-acceptance/check.mjs
node research/interventions/gale-shapley-deferred-acceptance/analyze.mjs
node research/trials/registry.mjs
```
