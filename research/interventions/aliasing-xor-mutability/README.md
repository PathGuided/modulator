# Rust Aliasing-XOR-Mutability Reference Boundaries

## What failure did you observe, and where is the evidence?

Across the 30 unguided `direct` builds in [the recorded observations](trials/three-boundary-reference-isolation/observations.json), all passed the benign functional probe. Only **14 of 30** passed all four probes, including 6/10 on Tencent HY4.1 Flash, 5/10 on DeepSeek V4.1 Flash and 3/10 on Mistral 5 Nano.

All 16 failures included an egress probe failure. Two also failed the ingress probe. Generic advice to avoid mutating inputs raised full passes to 10/10 on HY4.1 Flash and 9/10 on Mistral 5 Nano. DeepSeek stayed at 5/10 with the same five egress failures.

## Which concept might explain the failure?

In [The Rust Language](https://dl.acm.org/doi/10.1145/2663171.2663188) (Nicholas D. Matsakis & Felix S. Klock II, *ACM SIGAda HILT*, 2014; rooted in John C. Reynolds's [Syntactic Control of Interference](https://dl.acm.org/doi/10.1145/512760.512766), *POPL*, 1978, and David Clarke, John Potter & James Noble's [Ownership Types for Flexible Alias Protection](https://dl.acm.org/doi/10.1145/286936.286947), *OOPSLA*, 1998), safe mutation rests on the **Aliasing XOR Mutability** invariant: any mutable value must have a single unique owner, and any value shared across an ownership boundary must either be immutable or deep-detached into an independent owned copy.

- **Analogy**: Unlike Rust's `rustc` borrow checker, JavaScript has no static lifetime or `&mut` type system, and a runtime prompt does not perform compile-time alias analysis.
- **Evidence tested here**: In a garbage-collected dynamic language, an in-memory stateful store interacts with external or historical aliases across exactly three architectural reference boundaries:
  1. **Ingress** (caller-owned nested `Map`/`Set`/`TypedArray`/object arguments entering `put`, `register`, or `commit`),
  2. **Egress** (records, derived instances and query results that callers can mutate), and
  3. **Checkpoint / Template / Fork** (saved undo/transaction frames or template records that must be detached both on *capture* and on *repeated restore/derivation*).
  The ownership prompt combines explicit guidance on all three boundaries with a recommendation to use `structuredClone`. The comparison measures that combination.

## What exactly changes for the agent, at what moment, and what stays fixed?

- **What changes**: In a single-call class synthesis prompt (`prompts.mjs`), `no-input-mutation-advice` (`primary[0]`) appends generic functional input-hygiene guidance (*"Do not mutate caller input arguments and avoid unintended side effects when updating state"*). `rust-three-boundary-ownership` (`primary[1]`) instead specifies Matsakis & Klock's three-boundary ownership firewall using `structuredClone` across (1) **Ingress**, (2) **Egress** (explicitly including memoized query-cache hits and derived instances), and (3) **Checkpoint / Template / History / Fork** (detaching both when capturing/deriving and when restoring/undoing). Unguided `direct` provides no ownership reminder.
- **At what moment**: Pre-generation prompt framing on a single independent generation call (`1` call per cell across all three arms).
- **What stays fixed**: Identical 10 service specifications (`tasks-part1.mjs`, `tasks-part2.mjs`), identical pinned OpenRouter endpoints (`tencent/fp8`, `pareto-inference/fp8`, `mistral/contributor` with `allow_fallbacks: false`), identical reasoning settings (`none` on HY4.1 Flash and DeepSeek V4.1 Flash; `minimal` on Mistral 5 Nano), `temperature: 0`, `max_tokens: 24000`, and an identical four-probe `node:vm` grader (`tasks.mjs`).

## What improvement do you predict? Where could the same intervention cause harm?

- **Prediction**: Pre-registered in `trials/three-boundary-reference-isolation/plan.json` (`planHash = 413eb392eecd694927d468bbfb1e37e43188134d47a82ccb29797ac93abbbf0b`): `>= 2` net valid task gains (`minImprovedTasks: 2`, `maxLosses: 1`) over `no-input-mutation-advice` at `<= 1.35x` cost per pass, while remaining non-inferior to `direct`.
- **Where it could cause harm**:
  1. **Checkpoint regressions**. HY4.1 Flash passed 10/10 with generic advice and 8/10 with the ownership prompt. The failed probes cover blueprint isolation and nested sandbox rollbacks (`feature-experiment-registry`) and cloning with undo and redo (`container-image-layer-index`). The logs do not identify the failed assertion or the underlying implementation error.
  2. **Runtime & domain limits**: Eager `structuredClone` trades deep-copy allocation overhead for reference isolation and throws `DataCloneError` on non-cloneable handles (closures, `WeakMap`, DOM nodes, or live sockets).

---

## Trial Results (`trials/three-boundary-reference-isolation/`)

Pre-registered prospective 10-service benchmark (`repeats: 1`, `90` total cells across 3 low-cost pinned endpoints, `0` cutoffs, `0` invalid replies, total spend **`$0.024062`** against `$0.20` budget).

### Paired Scorecard & Four-Boundary Decomposition

Each build must pass all four probes (benign, ingress, egress and checkpoint) to receive `P`. The egress probe mutates a returned record or derived instance, then mutates the first query result and checks the next read. It never mutates the cache hit itself. A store that copies only on a miss can pass this probe while exposing a live cached value on a hit.

| Model (Pinned Provider, Effort) | `direct` | `no-input-mutation-advice` (`primary[0]`) | `rust-three-boundary-ownership` (`primary[1]`) | Boundary Breakdown (`direct` $\to$ `advice` $\to$ `ownership`: Benign / Ingress / Egress / Ckpt) | Paired $\Delta$ vs `advice` (vs `direct`) | Cost / Pass (`advice` $\to$ `ownership`, Ratio) | Decision |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`, `none`) | `5/10` (`$0.00265`) | `5/10` (`$0.00277`) | **`9/10`** (`$0.00262`) | `10/10/5/10` $\to$ `10/10/5/10` $\to$ **`10/10/10/9`** | **`+5 / -1`** (`+5 / -1`) | `$0.000554` $\to$ **`$0.000291`** (**`0.53x`**) | **`advance`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`, `minimal`) | `3/10` (`$0.00320`) | `9/10` (`$0.00392`) | **`10/10`** (`$0.00369`) | `10/9/3/10` $\to$ `10/10/9/10` $\to$ **`10/10/10/10`** | `+1 / -0` (`+7 / -0`) | `$0.000436` $\to$ **`$0.000369`** (**`0.85x`**) | **`hold`** |
| `tencent/hy4.1-flash` (`tencent/fp8`, `none`) | `6/10` (`$0.00183`) | **`10/10`** (`$0.00183`) | `8/10` (`$0.00155`) | `10/9/6/10` $\to$ **`10/10/10/10`** $\to$ `10/10/10/8` | `+0 / -2` (`+4 / -2`) | `$0.000183` $\to$ `$0.000193` (`1.06x`) | **`retire`** |
| **Pooled (30 builds / arm)** | **`14/30` (`46.7%`)** | **`24/30` (`80.0%`)** | **`27/30` (`90.0%`)** | `30/28/14/30` $\to$ `30/30/24/30` $\to$ **`30/30/30/27`** | **`+6 / -3`** (`+16 / -3`) | `$0.000355` $\to$ **`$0.000291`** (**`0.82x`**) | **1 `advance`, 1 `hold`, 1 `retire`** |

### Key Mechanistic Findings
### Results by boundary and model

The direct builds passed 30/30 benign and checkpoint probes and 14/30 egress probes. Under the ownership prompt, all 30 passed the ingress and egress probes. The grader detected `structuredClone` calls in 24/30 ownership replies and none of the direct or generic-advice replies.

DeepSeek failed the same five egress probes under direct and generic prompting (`packet-capture-ring-store`, `timeseries-rollup-cache`, `route-policy-rib-table`, `orderbook-risk-collar-ledger`, `audio-patch-bay-matrix`). The ownership prompt recovered all five and lost one checkpoint case. With four net gains and a 47.4% reduction in cost per pass versus generic advice, this route qualified for further evaluation.

Mistral passed 10/10 under the ownership prompt. The gain of one task over generic advice was below the two-task threshold. HY4.1 lost two tasks, so the ownership prompt retired on that route.

## Limitations

- Single-class synchronous in-memory JavaScript modules (`10` tasks × `3` arms × `3` models = `90` cells, `repeats: 1`), omitting `meta/muse-ember-1.1` under the low-cost trio budget allocation.
- `structuredClone` detachment adds allocation cost proportional to payload size and requires manual serializer/copy adapters when state graphs contain non-cloneable function callbacks or I/O handles.

## Offline Reproduction & Verification

```bash
node research/interventions/aliasing-xor-mutability/check.mjs
node research/interventions/aliasing-xor-mutability/analyze.mjs
node research/trials/registry.mjs
```
