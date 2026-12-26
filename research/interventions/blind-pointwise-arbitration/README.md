# Code-blinded pointwise disagreement arbitration

Replaces code-visible Best-of-2 LLM-as-Judge selection with a zero-LLM differential execution harness (`arbitrator.mjs`, 300 seeded domain traces in `node:vm`, ~25 ms) that shortcuts unanimous or single-crashing pairs at 0 extra tokens and, on behavioral divergence, asks a tiny code-blinded adjudicator call to trace the specification by hand on a single minimal separating input `x*` (`|x*| <= 5` operations) without ever seeing either draft's source code.

## Failure observed

In [`n-version-differential-crossover`](../n-version-differential-crossover/README.md) (`trials/stock-dual-family-selection`), two independent workhorse implementations achieved a `5/6 (83.3%)` oracle union, yet placing both builds side-by-side before an LLM judge (`nversion-select` and `nversion-crossover`) scored only `3/6 (50.0%)` and was retired. When two independent drafts disagree on a subtle boundary, unit conversion, tie-break, or rollback invariant, a code-visible judge reading both implementations (`best-of-2-code-judge`) anchors on surface code cleanliness or shares the generator's misconception, frequently picking the cleaner-looking buggy draft or introducing a regression while merging them—while paying for a full third synthesis call on 100% of tasks even when both drafts already agree.

## Concept

Combines the **NP-vs-P synthesis-versus-pointwise-evaluation gap** in computational complexity (Karp, *Reducibility Among Combinatorial Problems*, 1972; Blum & Kannan, *Designing Programs That Check Their Work*, JACM 1995) with **Condorcet behavioral disagreement isolation** (Avizienis, *The N-Version Approach to Fault-Tolerant Software*, IEEE TSE 1985):
- Synthesizing a globally bug-free program across all reachable state transitions is a search over an exponential program space, and static equivalence/verification of two arbitrary programs is undecidable / co-NP-hard over bounded domains.
- Evaluating the specification by hand on **one concrete 2–4 operation input trace `x*`** is a forward polynomial-time trace (`Spec(x*) -> y*`) free of code-anchoring bias when the adjudicator is **strictly blinded to both source implementations**.
- This is a computational analogy tested empirically here: pointwise arbitration can still fail whenever the model misreads an ambiguous specification clause in the exact same direction during manual tracing as during code generation, or when 300 domain-schema probes miss a rare reachable state.

## What changes for the agent

Across 10 stateful/multi-rule JavaScript tasks with `#private`-encapsulated host classes and 4 pinned OpenRouter endpoints, task prompts, host classes, token limits (`maxTokens: 24000`), and pinned routes stay fixed while the selection protocol varies across three arms:
1. `single-draft` (1-call baseline): one synthesis call at `temperature: 0.2`.
2. `best-of-2-code-judge` (guaranteed 3-call active control): two independent synthesis calls (`DraftA`, `DraftB` at `temperature: 0.6`), followed by a third call (`temperature: 0.2`) that inspects `(Spec, DraftA_Code, DraftB_Code)` and emits its chosen or repaired ```js``` implementation.
3. `blind-pointwise-arbitrator` (2-to-3 call primary treatment): two independent synthesis calls (`DraftA`, `DraftB` at `temperature: 0.6`), followed by a `$0`-LLM deterministic differential run in `arbitrator.mjs` executing both drafts on 300 zero-oracle domain inputs sorted by ascending operation count:
   - If one draft fails syntax or throws at runtime while the other completes all 300 probes cleanly, the non-crashing draft is returned immediately (`0` extra LLM calls; 2 calls total).
   - If `DraftA(x) ≡ DraftB(x)` across all 300 probes, `DraftA` is returned immediately (`0` extra LLM calls; 2 calls total).
   - Only when both drafts run cleanly and diverge does the host select the **shortest separating witness `x*`** (minimizing operation count, then serialized byte length) and issue **one tiny code-blinded pointwise adjudicator call** (`maxTokens: 4096`, `temperature: 0.0`) showing **only `(Spec, x*, CandidateOutput_1, CandidateOutput_2)` — zero source code from `DraftA` or `DraftB`** — returning `{"expectedOnXStar": ..., "match": "1" | "2" | "neither"}` to select `DraftA` or `DraftB` (at most 3 calls total, strictly fewer calls and lower token spend than `best-of-2-code-judge`).

## Predicted improvement and failure modes

Predicted to outperform `best-of-2-code-judge` (primary comparison) at **strictly lower total USD spend and lower cost-per-pass**—and substantially lift accuracy over `single-draft` toward the 2-draft oracle union—by eliminating code-anchoring bias on asymmetric (`1 pass, 1 fail`) pairs while paying `0` judge tokens on unanimous pairs. Failure modes:
- Unlike `best-of-2-code-judge`, pure selection over `{DraftA, DraftB}` is upper-bounded by the 2-draft oracle union (`DraftA ∨ DraftB`): when both drafts fail on different bugs, `best-of-2-code-judge` can occasionally synthesize a repaired merge whereas `blind-pointwise-arbitrator` can only pick `DraftA` or `DraftB`.
- If a separating input `x*` still requires subtle arithmetic (e.g., multi-step `roundHalfEven` cascades), an unguided adjudicator with `reasoning: none` may miscalculate `expectedOnXStar` by 1 cent and pick the wrong draft.

## First trial results (`pointwise-witness-selection`)

Prospective 10-task, 3-arm decision trial (`planHash` `4b1c2cde149a0b9174c194517fd53f906c81e76b58456292d472f2f0441df2c2`, 120 cells, `$0.1057` total spend vs `$0.42` budget, `0` cutoffs, `0` invalid outputs) across all four pinned OpenRouter routes (`allow_fallbacks: false`), primary comparison `best-of-2-code-judge` vs `blind-pointwise-arbitrator`:

| Model (Pinned Route) | `single-draft` (10c) | `best-of-2-code-judge` (30c) | `blind-pointwise-arbitrator` | `F->P` vs `code-judge` | `F->P` vs `single-draft` | Cost Delta vs `code-judge` | Verdict |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `meta/muse-ember-1.1` (`meta`) | `9/10` (`$0.0049`) | `9/10` [union `9`] (`$0.0172`, `30c`) | **`10/10`** [union `10`] (`$0.0102`, `20c`) | `+1 / -0` | `+1 / -0` | **-40.9%** (`-10` calls) | **`hold`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `8/10` (`$0.0020`) | **`9/10`** [union `8`] (`$0.0067`, `30c`) | `7/10` [union `8`] (`$0.0036`, `23c`) | `+0 / -2` | `+0 / -1` | **-45.7%** (`-7` calls) | **`retire`** |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `8/10` (`$0.0038`) | `8/10` [union `8`] (`$0.0121`, `30c`) | **`9/10`** [union `9`] (`$0.0075`, `21c`) | `+1 / -0` | `+1 / -0` | **-37.8%** (`-9` calls) | **`hold`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `10/10` (`$0.0072`) | `10/10` [union `10`] (`$0.0171`, `30c`) | `10/10` [union `10`] (`$0.0133`, `20c`) | `+0 / -0` | `+0 / -0` | **-22.6%** (`-10` calls) | **`hold`** |
| **Total (40 pairs/arm)** | **`35/40` (`87.5%`, `$0.0179`)** | **`36/40` (`90.0%`, `$0.0532`, `120c`)** | **`36/40` (`90.0%`, `$0.0346`, `84c`)** | **`+2 / -2` (`net 0`)** | **`+2 / -1` (`net +1`)** | **-34.9% USD (`-30.0%` calls)** | `3 hold, 1 retire` |

### Key mechanistic findings

1. **300-trace zero-LLM differential probing is a `97.1%`-precision pass certificate:** Across `40` dual-draft pairs in `blind-pointwise-arbitrator`, `35/40 (87.5%)` agreed across all 300 seeded `node:vm` probes (`34/35 = 97.1%` true hidden-oracle passes; only `1/35`, DeepSeek on `bitemporal-rate-intervals`, shared an `A=F, B=F` misconception) and `1/40` resolved via crash count (`both_crashed` on HY4.1 Flash `numa-gang-reservations`), eliminating **`36/40 (90.0%)` of third-call judge requests** and cutting Best-of-2 spend by **34.9%** (`$0.0346` vs `$0.0532`).
2. **Minimal witness isolation & code-blinded `Spec(x*)` evaluation:** On the `4` diverging pairs (`xStarOps` of `2, 2, 4, 7`, mean `3.75` operations), the code-blinded pointwise adjudicator derived the exact hidden-oracle return value `expectedOnXStar` on **`3/4 (75.0%)`** witnesses without seeing any candidate code, rescuing `A=F, B=P -> P` on DeepSeek V4.1 Flash (`numa-gang-reservations`, `|x*| = 2` ops, `-44.7%` cost-per-pass vs `code-judge`) and on Tencent HY4.1 Flash (`dag-reactive-spreadsheet`, `|x*| = 2` ops).
3. **Both predicted failure modes materialized on `tencent/hy4.1-flash` (`reasoning: none`):** (a) On `semver-lock-resolver`, both drafts failed (`A=F, B=F`, union = `F`); although the code-blinded adjudicator derived the exact oracle output on the 7-op witness `x*`, pure selection over `{DraftA, DraftB}` could not exceed the `8/10` 2-draft union, whereas `best-of-2-code-judge` synthesized a repaired merge (`A=F, B=F -> P`). (b) On `cdn-origin-shield-swr`, non-thinking manual trace adjudication mis-tracked a 4-op two-tier SWR revalidation (`A=P, B=F -> F`).
4. **Honest calibration limitation:** Although disjoint 2-task calibration probes averaged `43.8%` single-draft pass rate (`25.0%` on `v2`, `62.5%` on `v3`), the 10-task trial suite proved easier (`87.5%` `single-draft`, including `10/10` ceiling on `mistralai/mistral-5-nano`), leaving few asymmetric (`1 pass, 1 fail`) disagreements (`3/40` pairs in `blind-pointwise-arbitrator`) and capping per-model gains at `+1/0` (below the pre-registered `minNetGains: 2` advancement bar).

### Offline verification

```sh
node research/interventions/blind-pointwise-arbitration/check.mjs
node research/interventions/blind-pointwise-arbitration/analyze.mjs
```
