# Aycock-Horspool Nullable Earley Chart Parsing (`earley-aycock-nullable-chart`)

## 1. Observed Failure & Evidence

When parsing runtime data-driven Context-Free Grammars (user-defined SQL/policy DSLs, direct & mutual left-recursive expressions `E -> E '+' T`, hidden-nullable left-recursion `A -> Opt B, B -> A '+' | 'x'`, cyclic unit productions `U <-> V`, and ambiguous parse forests), non-reasoning coding models collapse completely (`2/6 = 33.3%` in disjoint scratch calibration; **`10/30 = 33.3%` in the prospective `direct` arm — `0/10` on `Tencent HY4.1 Flash` and `0/10` on `DeepSeek V4.1 Flash`**):

1. **Left-Recursion & Unindexed Chart Collapse on Non-Reasoning Endpoints (`16/20` `direct` builds fail Gate 1; `2/20` time out):** Without internal thinking, `HY4.1 Flash` (`0/10`) and `DeepSeek V4.1 Flash` (`0/10`) either write recursive-descent/memoized combinators that fail on direct or mutual left recursion (`16/20`) or loop past `1,500ms` (`2/20`).
2. **Earley's 1970 Late-Predicted $\varepsilon$-Nullability Bug (`2/10` `direct` builds on `DeepSeek V4.1` + `1/2` calibration build on `Mistral 5 Nano`):** Standard textbook Earley implementations that pass Gate 1 left recursion still fail Gate 2 whenever a repeated or late-predicted nullable nonterminal `A` has already deduplicated `(A -> •, k)` in `chart[k]` before a subsequent item `(S -> A • A, 0)` registers in `chart[k].waiting[A]`.
3. **1-Sentence Chart Advice Insufficiency (`1/20 = 5.0%` across `HY4.1 Flash` + `DeepSeek V4.1`):** Telling models in prose to *"use dynamic-programming chart parsing with deduplicated states"* (`general-cfg-chart-parsing-advice`) left `HY4.1 Flash` at `0/10` and `DeepSeek V4.1` at `1/10` (while triggering `2` `16,384`-token output cutoffs on `DeepSeek V4.1` as it improvised verbose CYK/Earley hybrids, nearly doubling `DeepSeek` spend `$0.00617 -> $0.01117`).

## 2. Explaining Concept & Source

- **Sources:**
  - Jay Earley (1970), *"An efficient context-free parsing algorithm"*, *Communications of the ACM*, 13(2), 94–102.
  - John Aycock & R. Nigel Horspool (2002), *"Practical Earley Parsing"*, *The Computer Journal*, 45(6), 620–630.
- **Mechanism vs. Evidence:** Precomputing the fixed-point `nullable` nonterminal set and immediately advancing `(ruleId, dot + 1, origin)` inside **Predict** whenever `nullable.has(rhs[dot])` resolves all zero-width derivations upfront. Consequently, **Complete** needs only propagate strictly positive-width spans (`origin < k`), eliminating both Earley's late-predicted $\varepsilon$-race and zero-width unit-cycle loops in ~35 lines while $O(1)$ `(ruleId, dot, origin)` deduplication bounds highly ambiguous `S -> S S` grammars to cubic time. Tested prospectively across `90` paired cells in [`trials/general-cfg-nullable-earley-chart-parsing/`](trials/general-cfg-nullable-earley-chart-parsing/).

## 3. Exact Intervention & Fixed Controls

- **What changes and when:** At single-turn implementation prompt assembly for runtime data-driven CFG engines, `aycock-horspool-earley-chart` appends one unified `186`-word (`<= 190`-word) schema-neutral invariant specifying fixed-point `nullable` precomputation, `chart[0..N]` columns with FIFO queue + `(ruleId, dot, origin)` deduplication + `waiting[X]` buckets, Aycock-Horspool `nullable.has(X)` immediate dot-advance in Predict, and `origin < k` positive-width Complete.
- **Active salience control (`general-cfg-chart-parsing-advice`):** Appends a 1-sentence (`31`-word) prose reminder to use dynamic-programming chart parsing with deduplicated states rather than recursive descent so left-recursive, ambiguous, cyclic, and nullable CFG rules terminate in polynomial time.
- **What stays fixed:** Identical 10 task specifications (disjoint from scratch calibration tasks `RuntimeCfgRecognizer` and `CfgSyntaxDiagnosticEngine`), 3 lower-cost pinned OpenRouter endpoints (`tencent/fp8`, `pareto-inference/fp8`, `mistral/contributor` with `allow_fallbacks: false`), effort/token settings (`none` + `16384` on HY4.1 Flash and DeepSeek V4.1 Flash; mandatory `minimal` + `32768` on Mistral 5 Nano), `temperature: 0.2`, and a blind 4-gate `node:vm` verifier (`1,500ms` timeout/gate).

## 4. Paired Trial Results, Mechanistic Analysis & Nearby Reversal Regime

### Paired Scorecard (`trials/general-cfg-nullable-earley-chart-parsing/`, `planHash = ac1bbf1e...2e00e2fd`)

Across all 30 model-task pairs, `aycock-horspool-earley-chart` lifted verified passes from **`10/30 (33.3%)`** (`direct`) and **`11/30 (36.7%)`** (`general-cfg-chart-parsing-advice`) to **`23/30 (76.7%)`** (`+13` valid `F -> P` rescues, **`0` losses vs `direct`** across all 30 cells!), rescuing the two non-reasoning Flash endpoints from **`0/20 (0.0%)` -> `13/20 (65.0%)`** while cutting total 3-model dollar spend by **`-40.0%`** (`$0.02538 -> $0.01522`) and `Mistral 5 Nano` cost per pass to **`0.63x` (`-37.0%`)**. All three routes record honest `hold` verdicts under `decisions.mjs` (`0`-pass control denominators on `HY4.1 Flash` and `DeepSeek V4.1`; `10/10` direct baseline on `Mistral 5 Nano` at `maxTokens: 32768`). Total 90-cell trial spend was **`$0.066588`** (`budgetUsd: 0.18`).

| Model (Pinned Route) | `direct` (`primary[0]`) | `general-cfg-chart-parsing-advice` | `aycock-horspool-earley-chart` (`primary[1]`) | Valid `F->P` / All Gains / Losses | Cost/Pass Ratio vs `direct` | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| `tencent/hy4.1-flash` (`tencent/fp8`, `none`) | `0/10` (`FFFFFFFFFF`, `$0.00316`, `n/a`) | `0/10` (`FFFFFFFFFF`, `$0.00244`, `n/a`) | **`6/10`** (`PFFFPPFPPP`, `$0.00188`, `$0.00031/pass`) | **`+6` / `+6` / `0`** (`+6 / 0` vs advice) | `0 -> 6` (`-40.5%` spend) | **`hold`** *(1)* |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`, `none`) | `0/10` (`FFFFFFFFFF`, `$0.00617`, `n/a`) | `1/10` (`FFFFCFPFFC`, `$0.01117`, `$0.01117/pass`) | **`7/10`** (`PPFFPPFPPP`, `$0.00322`, `$0.00046/pass`) | **`+7` / `+7` / `0`** (`+5 / 1` vs advice) | `0 -> 7` (**`0.04x`** vs advice) | **`hold`** *(1)* |
| `mistralai/mistral-5-nano` (`mistral/contributor`, `minimal`) | `10/10` (`PPPPPPPPPP`, `$0.01605`, `$0.00161/pass`) | `10/10` (`PPPPPPPPPP`, `$0.01239`, `$0.00124/pass`) | **`10/10`** (`PPPPPPPPPP`, `$0.01011`, `$0.00101/pass`) | `0` / `0` / **`0`** (`0 / 0` vs advice) | **`0.63x` (`-37.0%`)** | **`hold`** *(2)* |
| **3-Model Total** | **`10/30` (`33.3%`, `$0.02538`)** | **`11/30` (`36.7%`, `$0.02600`)** | **`23/30` (`76.7%`, `$0.01522`)** | **`+13` valid / `+13` all / `0` losses** | **`-40.0%` total spend** | **`3 hold`** |

*(1) `tencent/hy4.1-flash` (`0/10 -> 6/10`, `0` losses) and `deepseek/deepseek-v4.1-flash-1214` (`0/10 -> 7/10`, `0` losses, `24.3x` lower cost per pass than `general-cfg-chart-parsing-advice`) are recorded strictly as `hold` under `decisions.mjs` because `0/10` on `direct` leaves control `costPerPass` undefined (`null`).*
*(2) `mistralai/mistral-5-nano` scored `10/10` across all arms under `maxTokens: 32768`, with `aycock-horspool-earley-chart` reducing reasoning tokens by **`-41.0%` (`121,733 -> 71,780`)** and wall-clock latency by **`-34.9%` (`414.4s -> 270.0s`)** at `0.63x` cost per pass.*

### Mechanistic 4-Gate Hazard Breakdown (Failures out of 10 per Arm)

| Model / Arm | Gate 1 (Left-Recursion / Basic) | Gate 2 (Aycock $\varepsilon$-Nullability) | Gate 3 (Unit Cycles & Contract) | Gate 4 (Ambiguous Cubic Scale) | Cutoffs (`C`) | Mean Gates (`/4`) |
| --- | --- | --- | --- | --- | --- | --- |
| `HY4.1 Flash` — `direct` / `advice` / **`aycock`** | `8` / `9` / `4` | `0` / `0` / **`0`** | `0` / `1` / **`0`** | `2` / `0` / **`0`** | `0` / `0` / **`0`** | `0.00` / `0.20` / **`2.40`** |
| `DeepSeek V4.1` — `direct` / `advice` / **`aycock`** | `8` / `6` / `3` | `2` / `1` / **`0`** | `0` / `0` / **`0`** | `0` / `0` / **`0`** | `0` / `2` / **`0`** | `0.20` / `0.50` / **`2.80`** |
| `Mistral 5 Nano` — `direct` / `advice` / **`aycock`** | `0` / `0` / **`0`** | `0` / `0` / **`0`** | `0` / `0` / **`0`** | `0` / `0` / **`0`** | `0` / `0` / **`0`** | `4.00` / `4.00` / **`4.00`** |

- **Why the remaining `3` non-reasoning tasks failed on `HY4.1 Flash` & `DeepSeek V4.1`:** Every single build that cleared Gate 1 under `aycock-horspool-earley-chart` passed **all four gates (`0` Gate-2 $\varepsilon$-nullability failures, `0` Gate-3 unit-cycle failures, `0` Gate-4 ambiguity timeouts across all `30/30` builds!)**. The 3 shared misses on both non-reasoning models (`multi-intent-command-grammar-router`, `incremental-stream-cfg-session`, `nonterminal-phrase-span-extractor`) stemmed from interface adaptation under `effort: none` (seeding single `GAMMA -> grammar.start` when the schema declared `grammar.intents: string[]`, or omitting span harvesting from `chart[end]`), whereas `Mistral 5 Nano` (`effort: minimal`) adapted all 3 cleanly (`10/10`).

### Limitations & Nearby Reversal Regime

- **Scope Limits:** Evaluated on 10 single-file JavaScript runtime CFG recognizers and valid-prefix chart engines (`repeats: 1`, `90` paired calls across 3 lower-cost pinned endpoints). Tasks requiring full Shared Packed Parse Forest (`SPPF`) derivation-tree enumeration on cyclic $\varepsilon$-grammars require Tomita/Scott binary SPPF node packing beyond a flat recognizer chart.
- **Nearby Reversal / Harm Regime:** **Fixed, deterministic LL(1) or operator-precedence expression grammars** known statically at compile time (e.g., JSON or arithmetic expressions, where linear-time Pratt TDOP or recursive descent avoids $O(N \cdot |G|)$ chart allocation overhead), or **context-sensitive grammars** (regex backreferences `\1`, indentation off-side layout) outside Context-Free Languages.

## Offline Verification

```bash
node research/interventions/earley-aycock-nullable-chart/check.mjs
node research/interventions/earley-aycock-nullable-chart/analyze.mjs
```
