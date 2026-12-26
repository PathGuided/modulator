# Ken Thompson Simultaneous NFA State-Set Frontier Simulation (`thompson-nfa-set-simulation`)

## 1. What failure did you observe, and where is the evidence?

When coding agents implement custom wildcard, glob, route-template, SQL `SIMILAR TO`, policy-ARN, DNA motif, or event-stream pattern matchers, unguided builds routinely translate user-supplied patterns into host `new RegExp(...)` strings or write unmemoized recursive depth-first backtracking (`match(pIdx, sIdx)`). Both strategies pass short unit examples in `<1 ms` while suffering catastrophic $O(2^N)$ exponential backtracking (`> 350 ms` hang) on ambiguous non-matching suffix inputs (`(a+)+b`, `{a,aa}+.js`, `(<INT>|<HEX>)+!`, `(dev-*a-v1|dev-*aa-v1)+`), alongside subtle boundary mismatches (`**/foo.js` on zero-directory top-level paths, `*` crossing `'/'`, SQL custom `escapeChar = '!'`, or IAM `${aws:username}` wildcard injection).

- **Disjoint calibration evidence:** On `cal-ag1-prometheus`, unguided `deepseek/deepseek-v4.1-flash-1214` compiled the metric pattern into `new RegExp(...)` and hit the `350 ms` `node:vm` timeout on length-34 repeated prefixes, while `tencent/hy4.1-flash` failed alternation boundary semantics.
- **Prospective benchmark evidence (`trials/hy41-deepseek-retained/`):** Across 10 disjoint pattern-matching tasks (`80` semantic boundary vectors + `10` length-36-to-44 adversarial ReDoS suffix bombs per task), unguided `direct` collapsed to **`1/10` (`10%`) on `tencent/hy4.1-flash`** (`3` ReDoS timeouts, `4` runtime throws, `2` semantic mismatches) and **`1/10` (`10%`) on `deepseek/deepseek-v4.1-flash-1214`** (`6` ReDoS VM timeouts and `3` reasoning-length cutoffs).

## 2. Which concept might explain the failure?

In **[Ken Thompson (1968), *"Regular Expression Search Algorithm"*, *Communications of the ACM* 11(6), 419–422](https://doi.org/10.1145/363347.363387)** (and Russ Cox's 2007 exposition *"Regular Expression Matching Can Be Simple And Fast"*), catastrophic backtracking arises from exploring each nondeterministic choice path separately in a depth-first search tree ($O(2^N)$ paths) rather than stepping the **deduplicated set of active NFA states** (`currStates -> nextStates`) simultaneously across input indices $i = 0 \dots N-1$ with cycle-safe $O(M)$ $\varepsilon$-closure (`visitedStamp`), which bounds worst-case runtime at $O(N \cdot M)$ and space at $O(M)$.

- **Analogy vs. empirical evidence:** Automaton theory guarantees $O(N \cdot M)$ execution for a *correctly wired* Thompson NFA, as confirmed offline in [`check.mjs`](./check.mjs) where all 10 reference Thompson NFA oracles solve `800/800` semantic cases and `100/100` ReDoS bombs in `<25 ms` per task while all 10 backtracking decoys time out on Gate 2. However, whether **single-pass LLM synthesis** of an explicit flat-array NFA compiler (`states[0..M-1]`, fragment pointer wiring, `Int32Array` `epsilonClosure`) outperforms a **1-sentence anti-ReDoS engineering reminder** (which allows the model to choose simpler 2D dynamic programming / `(astNode, inputIdx)` memoization) is strictly an empirical question—and our active-control comparison decisively falsified the flat-array NFA prescription.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

At single-turn implementation time (`temperature: 0.2`, `maxTokens: 24000`, fenced `js` output), task specifications, model routes, and the 2-gate blind `node:vm` grader (`timeout: 350 ms`) remain 100% fixed across three arms:

1. **`direct`:** Exact matcher specification and exported function contract only.
2. **`redos-backtracking-advice` (`primary[0]` matched-attention active control):** Appends a 1-sentence engineering reminder to handle all wildcard/escape/quantifier edge cases and guarantee linear/polynomial worst-case runtime with zero catastrophic backtracking or ReDoS hangs.
3. **`thompson-nfa-frontier` (`primary[1]` treatment):** Appends an explicit 4-point Ken Thompson (1968) Simultaneous NFA State-Set Frontier specification forbidding recursive backtracking and host `new RegExp` compilation, prescribing an explicit `0 .. M - 1` NFA state array, $O(M)$ visited-stamp `epsilonClosure`, and sequential `currStates -> nextStates` frontier stepping.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction tested:** We hypothesized `thompson-nfa-frontier` would eliminate Gate 2 ReDoS timeouts and beat both `direct` and `redos-backtracking-advice` by $\ge 2$ net valid gains per model (`maxLosses <= 1`, `maxCostPerPassRatio <= 1.45`).
- **Observed falsification & implementation-complexity harm:** While `thompson-nfa-frontier` **did eliminate 100% of Gate 2 ReDoS timeouts** across all 20 retained cells (`0/20` timeouts vs `9/20` in `direct`) and beat `direct` **`1/10 -> 6/10`** on `DeepSeek V4.1`, the 1-sentence **`redos-backtracking-advice` control ALSO eliminated 100% of ReDoS timeouts (`0/20` timeouts)**—avoiding `new RegExp` in 11/11 passing builds via compact memoized AST/DP matching—and reached **`8/10` on `DeepSeek V4.1`** and **`3/10` on `HY4.1 Flash`** vs **`6/10`** and **`0/10`** for `thompson-nfa-frontier`. Forcing non-reasoning `HY4.1 Flash` (`effort: 'none'`) to wire flat NFA fragment indices in a single pass induced `7/10` runtime throws.
- **Nearby reversal regime (theoretic boundary):** Backreference and context-sensitive dynamic substring equality patterns (e.g., `\1` matching an arbitrary previously captured substring $ww$), where membership is NP-complete (Alfred V. Aho 1990) and cannot be recognized by a fixed-$M$ stateless Thompson NFA frontier without backtracking or exponential state expansion.

---

## Empirical Results

### Trial Accounting (`$0.138769 / $0.140000` budget cap)

- **`trials/linear-frontier-vs-catastrophic-backtracking/` (`incomplete`):** Prospective 90-cell schedule (`seed: 2026122631`, `planHash: 24bac463280a5f635c9e448fe5edcd216d8b7e7d6c20bf480564130764caaabb`, `budgetUsd: 0.14`). Pre-call budget enforcement halted dispatch cleanly at **`68/90` assignments (`knownUsd: $0.138769`, `unknownCharges: 0`)** after 100% completion of `tencent/hy4.1-flash` (`30/30`, `$0.011724`) and `deepseek/deepseek-v4.1-flash-1214` (`30/30`, `$0.116395`, driven by long reasoning traces and 6 length cutoffs). The partial 3rd-block `mistralai/mistral-5-nano` assignments (`8/30`, `$0.010650`) were excluded unscored.
- **`trials/hy41-deepseek-retained/` (`retrospective`, `newUsd: 0`):** Scores the two 100%-complete 30-job route blocks (`60/60` paired assignments, `retainedUsd: $0.128119`, `planHash: 4d6b6bab9fd5c25cbc6135d7d9fe15cda1e19391a0f86b57e1657a2528c4e582`).

### Paired Scorecard & Fault Breakdown (`hy41-deepseek-retained`)

| Model (Pinned Route) | Arm | Passes | Marks (`10` tasks) | ReDoS Timeouts | Semantic Fails | Runtime Throws | Cutoffs | Cost (USD) | Cost / Pass | Verdict (vs `advice`) |
| --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `tencent/hy4.1-flash` (`tencent/fp8`, `none`) | `direct` | `1/10` | `FFFFFPFFFF` | `3` | `2` | `4` | `0` | `$0.00325` | `$0.00325` | — |
| `tencent/hy4.1-flash` (`tencent/fp8`, `none`) | `redos-backtracking-advice` (`primary[0]`) | **`3/10`** | `FFPFFFPPFF` | **`0`** | `4` | `3` | `0` | `$0.00419` | **`$0.00140`** | control |
| `tencent/hy4.1-flash` (`tencent/fp8`, `none`) | `thompson-nfa-frontier` (`primary[1]`) | `0/10` | `FFFFFFFFFF` | **`0`** | `3` | `7` | `0` | `$0.00428` | — | **`retire`** (`-3` net) |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`, `low`) | `direct` | `1/10` | `FFCFPCFCFF` | `6` | `0` | `0` | `3` | `$0.03675` | `$0.03675` | — |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`, `low`) | `redos-backtracking-advice` (`primary[0]`) | **`8/10`** | `PPPFPPPPPC` | **`0`** | `1` | `0` | `1` | `$0.04076` | **`$0.00510`** | control |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`, `low`) | `thompson-nfa-frontier` (`primary[1]`) | `6/10` | `PCPFFPCPPP` | **`0`** | `1` | `1` | `2` | `$0.03888` | `$0.00648` | **`retire`** (`0` valid gains, `3` losses) |

### Key Scientific Takeaway

Unguided models default to `new RegExp(...)` translation even on security-sensitive user-supplied patterns (`1/10` pass rate on both models). However, **once explicitly reminded to avoid catastrophic backtracking (`redos-backtracking-advice`), models already possess polynomial memoized-DP / state-set techniques** (`1/10 -> 8/10` on `DeepSeek V4.1`, `1/10 -> 3/10` on `HY4.1 Flash`, `0/20` ReDoS timeouts). Over-specifying a low-level flat NFA state compiler degrades single-turn synthesis reliability (`retire` on both models).

### Limitations

- Single-turn synthesis without an interactive `node:vm` test-and-repair loop (`repeats: 1`, `10` tasks).
- `mistralai/mistral-5-nano` (`8/30` jobs before the `$0.14` pre-call budget guard) was excluded unscored under the hard `$0.14` study budget cap because `DeepSeek V4.1` consumed `$0.11640` (`83.9%` of budget).

### Offline Reproduction

```sh
node research/interventions/thompson-nfa-set-simulation/check.mjs
node research/interventions/thompson-nfa-set-simulation/analyze.mjs
node research/trials/registry.mjs
```
