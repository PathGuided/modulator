# Aho-Corasick Failure & Output-Closure Automaton (`aho-corasick-failure-automaton`)

## 1. Observed Failure & Evidence

When synthesizing multi-pattern dictionary scanners and chunked stream processors (DLP credential/secret detectors, biomedical NER lexicon taggers, FASTA genomic motif indexers, binary `Uint8Array` magic-header carvers, leftmost-longest macro expanders, identifier-boundary linters, priority taxonomy span resolvers, whitespace-collapsed clinical phrase taggers, firewall signature monitors, and grouped log co-occurrence correlators), affordable coding models exhibit three systematic failures verified in disjoint scratch calibration (`2/6 = 33.3%` direct pass rate, `0` cutoffs) and confirmed on our 10-task prospective suite (`13/30 = 43.3%` `direct` pass rate):

1. **$O(K \cdot N)$ Per-Pattern Loops, Root-Restart Tries, and Alternation `RegExp` Traps:** Iterating `indexOf` across $K = 2{,}500$ patterns or restarting a failure-free prefix trie at every stream index degrades to $O(K \cdot N)$ or $O(N \cdot L_{\max})$ on shared-prefix streams (`> 350ms` timeout in Gate 3: `5/30` `direct` failures), while `new RegExp(dict.join('|'), 'g')` silently skips overlapping and multi-rule matches.
2. **Missing BFS Dictionary-Suffix Output Closure (`dictLink` Internal Substring Blindspot):** Models that attempt an Aho-Corasick trie frequently check only `node.ownOutputs` at the active state without propagating terminal outputs along BFS failure links (`dictLink[v] = ownOutputs[fail[v]].length ? fail[v] : dictLink[fail[v]]`). When the dictionary contains `["abcdef", "bcd"]` and the stream contains `"abcde"`, the automaton walks `0 -> a -> b -> c -> d -> e` without ever taking a failure transition at `'d'`, dropping `"bcd"` completely (`8/30` `direct` Gate-1 failures).
3. **Chunk-Boundary Split Loss or Duplicate Re-Emission:** Buffering or scanning `pushChunk(chunk)` calls independently drops matches straddling 1-character / 1-byte chunk boundaries or double-counts overlapping tail windows (`3/30` `direct` Gate-2 failures).

## 2. Explaining Concept & Source

- **Source:** Alfred V. Aho & Margaret J. Corasick (1975), *"Efficient String Matching: An Aid to Bibliographic Search"*, *Communications of the ACM*, 18(6), 333–340.
- **Analogy vs. Evidence:** Aho & Corasick's Theorems 1–3 prove that augmenting a finite prefix trie with breadth-first longest-proper-suffix failure transitions `fail[v]` and dictionary-suffix output closure `output(v) = own(v) ∪ output(fail[v])` makes every multi-pattern dictionary match reachable from a single persistent state cursor in amortized $O(1)$ transitions per input symbol ($O(N + \sum |P| + M)$ total time), invariant to arbitrary input chunking. Whether explicitly prescribing the 3-part `(Prefix Trie, BFS fail + dictLink Closure, Persistent Stream Cursor)` architecture lifts single-turn code synthesis over matched multi-pattern streaming reminders is tested empirically in [`trials/dictionary-automaton-and-chunk-streaming/`](trials/dictionary-automaton-and-chunk-streaming/).

## 3. Exact Intervention & Fixed Controls

- **What changes and when:** At single-turn implementation prompt assembly for multi-pattern dictionary or streaming scan modules, `aho-corasick-output-closure` appends a compact architectural specification requiring (1) a root-`0` prefix trie, (2) level-order BFS `fail[v]` and `dictLink[v]` output-suffix link computation, and (3) a persistent `(state, globalOffset)` instance cursor across chunk boundaries.
- **Active control (`multipattern-streaming-advice`):** Appends a matched-attention prose checklist warning against $O(K \cdot N)$ scans, missed overlapping/internal substring matches, and 1-unit chunk-boundary split bugs without prescribing the Aho-Corasick `fail`/`dictLink` construction.
- **What stays fixed:** Identical 10 task specifications, 3 lower-cost pinned OpenRouter provider routes (`tencent/fp8`, `pareto-inference/fp8`, `mistral/contributor` with `allow_fallbacks: false`), reasoning effort settings (`none` on HY4.1 Flash and DeepSeek V4.1 Flash; mandatory `minimal` on Mistral 5 Nano), `temperature: 0.2`, `max_tokens: 24000`, and a blind 3-gate `node:vm` verifier.

## 4. Predictions & Nearby Reversal Regime

- **Prediction:** `aho-corasick-output-closure` will reduce missing `dictLink` internal-substring drops (Gate 1) and $O(K \cdot N)$ / root-restart scale timeouts (Gate 3), achieving `>= 2` net task gains at `<= 1.35x` cost per pass over `direct` and separating cleanly from `multipattern-streaming-advice`.
- **Nearby Reversal / Harm Regime:** Single-pattern exact substring search ($K = 1$, where native SIMD `indexOf` / Boyer-Moore avoids upfront trie allocation and BFS preprocessing overhead) and approximate fuzzy edit-distance matching (Levenshtein distance $d \ge 2$, where Myers bit-parallel vectors or Levenshtein automata replace exact prefix failure links).

---

## Trial Results: `dictionary-automaton-and-chunk-streaming`

- **Pre-registered `planHash`:** `e7d0550c83032954ec0303feda5fc52b32c6c94f627e650682d6165deac9d417`
- **Cells & Spend:** `90` single-turn synthesis calls (`3` models × `3` arms × `10` tasks, `0` cutoffs, `0` invalid outputs), total spend **`$0.034399`** (`budgetUsd: 0.14`).

### Paired Per-Model Scorecard (`primary: ["direct", "aho-corasick-output-closure"]`)

| Model (Pinned Provider) | `direct` Passes (`$/pass`) | `multipattern-streaming-advice` Passes (`$/pass`) | `aho-corasick-output-closure` Passes (`$/pass`) | Paired vs `direct` (`G/L`, Net, Cost Ratio) | Paired vs Advice (`G/L`, Net) | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| `tencent/hy4.1-flash` (`tencent/fp8`, `none`) | `1/10` (`$0.001588`) | `2/10` (`$0.000930`) | **`5/10`** (`$0.000446`) | `5G / 1L` (`+4`, **`0.28x`**) | `4G / 1L` (`+3`) | **`advance`** |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`, `none`) | `4/10` (`$0.000771`) | `7/10` (`$0.000401`) | **`8/10`** (`$0.000458`) | `4G / 0L` (`+4`, **`0.59x`**) | `2G / 1L` (`+1`) | **`advance`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`, `minimal`) | `8/10` (`$0.000624`) | `4/10` (`$0.002017`) | **`9/10`** (`$0.000679`) | `2G / 1L` (`+1`, `1.09x`) | `6G / 1L` (`+5`) | **`hold`** |
| **Aggregate (`30` cells / arm)** | **`13/30` (`43.3%`)** | **`13/30` (`43.3%`)** | **`22/30` (`73.3%`)** | **`11G / 2L` (`+9` net)** | **`12G / 3L` (`+9` net)** | **2 `advance`, 1 `hold`** |

### Mechanistic Hazard Breakdown (`30` Submissions per Arm)

| Failure Mode (First Failing Gate) | `direct` | `multipattern-streaming-advice` | `aho-corasick-output-closure` | Delta (`AC` vs `direct`) |
| --- | --- | --- | --- | --- |
| Gate 1: Missing `dictLink` Output Closure / Overlap (`missing_output_closure_or_overlap`) | `8` | `11` | **`6`** | `-2` (`-5` vs advice) |
| Gate 2: 1-Unit Chunk-Boundary Split Drift (`chunk_boundary_split_hazard`) | `3` | `1` | **`1`** | `-2` |
| Gate 3: $2{,}500 \times 55{,}000$ Shared-Prefix Scale Timeout (`scale_timeout_or_quadratic_blowup`) | `5` | `5` | **`1`** | **`-4` (`-80%`)** |
| Other Functional Hazards | `1` | `0` | **`0`** | `-1` |
| Mean Gates Passed (out of `3.00`) | `1.73` | `1.67` | **`2.30`** | **`+0.57` gates** |

### Key Scientific Insights

1. **Zero Aggregate Lift from Generic Streaming Warnings vs. `+30 pp` Lift from Explicit `fail + dictLink` Closure:** Across all 30 model-task pairs, matched prose reminders (`multipattern-streaming-advice`) achieved **`13/30` (`43.3%`)**—identical to unguided `direct` (`13/30`)—whereas `aho-corasick-output-closure` rose to **`22/30` (`73.3%`)**, cutting `2,500 × 55,000` shared-prefix scale timeouts by **80% (`5 -> 1`)** (`3 -> 0` on `DeepSeek V4.1 Flash`).
2. **Iatrogenic Reasoning Collapse under Unstructured Multi-Constraint Warnings on `Mistral 5 Nano`:** On `Mistral 5 Nano` (`minimal` mandatory reasoning), `multipattern-streaming-advice` inflated reasoning tokens by **`+73%` (`31,334 -> 54,318`)** while crashing accuracy from **`8/10 -> 4/10`** (`2 -> 4` scale timeouts, `0 -> 2` overlap failures). Warning a small reasoning model about three simultaneous hazards (overlaps, 1-char splits, and scale) without naming the invariant induced ad-hoc chunk re-buffering and failure-free root-restart tries; supplying Aho & Corasick's exact `fail + dictLink` construction kept reasoning concise (`36,103` tokens, `20%` faster wall-clock) and reached **`9/10`** (`1` net gain over `8/10` `direct`, recorded honestly as `hold` under the `minNetGains: 2` gate).
3. **Non-Reasoning Flash Efficiency:** Under `effortOverride: 'none'`, `aho-corasick-output-closure` lifted `Tencent HY 4.1 Flash` **`5×` (`1/10 -> 5/10` at `0.28x` cost/pass)** and doubled `DeepSeek V4.1 Flash` (**`4/10 -> 8/10` with `0` losses at `0.59x` cost/pass**).

### Limitations & Offline Reproduction

- **Limitations:** Evaluates single-file synchronous JS classes (`repeats: 1`, `10` tasks across the `3` lower-cost pinned routes). Remaining non-reasoning `HY4.1 Flash` misses (`5/10`) concentrated on compound post-automaton state machines (raw-to-normalized whitespace offset ring mapping in `clinical-whitespace-phrase-tagger` and deferred right-identifier lookahead in `identifier-boundary-lint-scanner`).
- **Offline Verification:**
  ```bash
  node research/interventions/aho-corasick-failure-automaton/check.mjs
  node research/interventions/aho-corasick-failure-automaton/analyze.mjs
  ```
