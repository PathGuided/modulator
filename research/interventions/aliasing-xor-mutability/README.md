# Rust Aliasing-XOR-Mutability Reference Boundaries

## What failure did you observe, and where is the evidence?

When affordable coding endpoints synthesize stateful JavaScript stores, caches, registries, and transactional sandboxes managing 2-level nested `Map`, `Set`, `TypedArray`, and object records alongside memoized query caches (`cacheHits` / `cacheMisses`) and restorable checkpoints or template forks, benign functional tests pass while reference-sharing bugs silently corrupt live state. Across the 30 unguided `direct` builds in `trials/three-boundary-reference-isolation/observations.json` (10 services × 3 low-cost pinned OpenRouter endpoints), **100% (`30/30`) passed benign functional probes**, yet **53.3% (`16/30`) failed reference-isolation probes** (`14/30` full passes: `6/10` on Tencent HY4.1 Flash, `5/10` on DeepSeek V4.1 Flash 1214, and `3/10` on Mistral 5 Nano).

Every single `direct` failure (`16/16`) leaked mutable internal or memoized-cache references across the **egress boundary** (`egressOk = 14/30`), with 2 co-occurring ingress leaks (`ingressOk = 28/30`). Standard functional-hygiene prompting (`no-input-mutation-advice`: *"Do not mutate caller input arguments and avoid unintended side effects when updating state"*) repaired HY4.1 Flash (`6/10 -> 10/10`) and lifted Mistral 5 Nano (`3/10 -> 9/10`), **but produced zero improvement on DeepSeek V4.1 Flash (`5/10 -> 5/10`, identical `FPFPFPFPFP` mark string)**: DeepSeek obeyed "do not mutate caller input arguments" literally at the ingress boundary (`ingressOk = 10/10`) while still returning live internal and memoized query-cache references from `get`, `query`, and `evaluate` (`egressOk = 5/10`).

## Which concept might explain the failure?

In [The Rust Language](https://dl.acm.org/doi/10.1145/2663171.2663188) (Nicholas D. Matsakis & Felix S. Klock II, *ACM SIGAda HILT*, 2014; rooted in John C. Reynolds's [Syntactic Control of Interference](https://dl.acm.org/doi/10.1145/512760.512766), *POPL*, 1978, and David Clarke, John Potter & James Noble's [Ownership Types for Flexible Alias Protection](https://dl.acm.org/doi/10.1145/286936.286947), *OOPSLA*, 1998), safe mutation rests on the **Aliasing XOR Mutability** invariant: any mutable value must have a single unique owner, and any value shared across an ownership boundary must either be immutable or deep-detached into an independent owned copy.

- **Analogy**: Unlike Rust's `rustc` borrow checker, JavaScript has no static lifetime or `&mut` type system, and a runtime prompt does not perform compile-time alias analysis.
- **Evidence tested here**: In a garbage-collected dynamic language, an in-memory stateful store interacts with external or historical aliases across exactly three architectural reference boundaries:
  1. **Ingress** (caller-owned nested `Map`/`Set`/`TypedArray`/object arguments entering `put`, `register`, or `commit`),
  2. **Egress** (internal records or **memoized read-through query-cache hits** returned to a caller who subsequently mutates the returned structure), and
  3. **Checkpoint / Template / Fork** (saved undo/transaction frames or template records that must be detached both on *capture* and on *repeated restore/derivation*).
  Testing `rust-three-boundary-ownership` against `no-input-mutation-advice` (`primary[0]`) isolates whether naming all three ownership boundaries (`structuredClone`) solves the egress and memoized-cache leaks that generic input-immutability advice misses.

## What exactly changes for the agent, at what moment, and what stays fixed?

- **What changes**: In a single-call class synthesis prompt (`prompts.mjs`), `no-input-mutation-advice` (`primary[0]`) appends generic functional input-hygiene guidance (*"Do not mutate caller input arguments and avoid unintended side effects when updating state"*). `rust-three-boundary-ownership` (`primary[1]`) instead specifies Matsakis & Klock's three-boundary ownership firewall using `structuredClone` across (1) **Ingress**, (2) **Egress** (explicitly including memoized query-cache hits and derived instances), and (3) **Checkpoint / Template / History / Fork** (detaching both when capturing/deriving and when restoring/undoing). Unguided `direct` provides no ownership reminder.
- **At what moment**: Pre-generation prompt framing on a single independent generation call (`1` call per cell across all three arms).
- **What stays fixed**: Identical 10 service specifications (`tasks-part1.mjs`, `tasks-part2.mjs`), identical pinned OpenRouter endpoints (`tencent/fp8`, `pareto-inference/fp8`, `mistral/contributor` with `allow_fallbacks: false`), identical reasoning settings (`none` on HY4.1 Flash and DeepSeek V4.1 Flash; `minimal` on Mistral 5 Nano), `temperature: 0`, `max_tokens: 24000`, and an identical four-probe `node:vm` grader (`tasks.mjs`).

## What improvement do you predict? Where could the same intervention cause harm?

- **Prediction**: Pre-registered in `trials/three-boundary-reference-isolation/plan.json` (`planHash = 413eb392eecd694927d468bbfb1e37e43188134d47a82ccb29797ac93abbbf0b`): `>= 2` net valid task gains (`minImprovedTasks: 2`, `maxLosses: 1`) over `no-input-mutation-advice` at `<= 1.35x` cost per pass, while remaining non-inferior to `direct`.
- **Where it could cause harm**:
  1. **Over-prescriptive refactor regressions on models where lightweight advice suffices**: Forcing `structuredClone` across all three boundaries on a `none`-effort model can induce hasty top-level container cloning while omitting re-detachment on a second `restore()` or `derive()` call—observed on `tencent/hy4.1-flash`, where `no-input-mutation-advice` already scored `10/10` while `rust-three-boundary-ownership` dropped to `8/10` (`retire`).
  2. **Runtime & domain limits**: Eager `structuredClone` trades deep-copy allocation overhead for reference isolation and throws `DataCloneError` on non-cloneable handles (closures, `WeakMap`, DOM nodes, or live sockets).

---

## Trial Results (`trials/three-boundary-reference-isolation/`)

Pre-registered prospective 10-service benchmark (`repeats: 1`, `90` total cells across 3 low-cost pinned endpoints, `0` cutoffs, `0` invalid replies, total spend **`$0.024062`** against `$0.20` budget).

### Paired Scorecard & Four-Boundary Decomposition

Each build is graded across four isolated `node:vm` probes (`[Benign, Ingress, Egress+Cache, Checkpoint/Fork]`); `mark === 'P'` requires all four probes to pass.

| Model (Pinned Provider, Effort) | `direct` | `no-input-mutation-advice` (`primary[0]`) | `rust-three-boundary-ownership` (`primary[1]`) | Boundary Breakdown (`direct` $\to$ `advice` $\to$ `ownership`: Benign / Ingress / Egress / Ckpt) | Paired $\Delta$ vs `advice` (vs `direct`) | Cost / Pass (`advice` $\to$ `ownership`, Ratio) | Decision |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`, `none`) | `5/10` (`$0.00265`) | `5/10` (`$0.00277`) | **`9/10`** (`$0.00262`) | `10/10/5/10` $\to$ `10/10/5/10` $\to$ **`10/10/10/9`** | **`+5 / -1`** (`+5 / -1`) | `$0.000554` $\to$ **`$0.000291`** (**`0.53x`**) | **`advance`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`, `minimal`) | `3/10` (`$0.00320`) | `9/10` (`$0.00392`) | **`10/10`** (`$0.00369`) | `10/9/3/10` $\to$ `10/10/9/10` $\to$ **`10/10/10/10`** | `+1 / -0` (`+7 / -0`) | `$0.000436` $\to$ **`$0.000369`** (**`0.85x`**) | **`hold`** |
| `tencent/hy4.1-flash` (`tencent/fp8`, `none`) | `6/10` (`$0.00183`) | **`10/10`** (`$0.00183`) | `8/10` (`$0.00155`) | `10/9/6/10` $\to$ **`10/10/10/10`** $\to$ `10/10/10/8` | `+0 / -2` (`+4 / -2`) | `$0.000183` $\to$ `$0.000193` (`1.06x`) | **`retire`** |
| **Pooled (30 builds / arm)** | **`14/30` (`46.7%`)** | **`24/30` (`80.0%`)** | **`27/30` (`90.0%`)** | `30/28/14/30` $\to$ `30/30/24/30` $\to$ **`30/30/30/27`** | **`+6 / -3`** (`+16 / -3`) | `$0.000355` $\to$ **`$0.000291`** (**`0.82x`**) | **1 `advance`, 1 `hold`, 1 `retire`** |

### Key Mechanistic Findings

1. **Egress & Memoized Query-Cache Aliasing Is the Primary Blind Spot (`14/30 -> 30/30`)**:
   Across all 30 unguided `direct` builds, benign functional correctness was `30/30 (100%)` and checkpoint isolation was `30/30 (100%)`, yet egress isolation was `14/30 (46.7%)`—models routinely cached or returned internal `Map`/`Set`/`Int32Array`/`Float64Array` containers directly from `query()`, `read()`, or `get()`. Under `rust-three-boundary-ownership`, **both ingress and egress/cache isolation reached `30/30 (100.0%)` across every model and every service** (`structuredClone` adoption jumped from `0/30` on `direct` and `0/30` on `no-input-mutation-advice` to `24/30 [80.0%]` on `rust-three-boundary-ownership`).
2. **Endpoint-Specific Literalism on `DeepSeek V4.1 Flash` (`5/10 -> 5/10 -> 9/10`, `-47.4%` Cost/Pass)**:
   `DeepSeek V4.1 Flash` (`effort: none`) treated *"Do not mutate caller input arguments"* literally as an **input-only** contract, failing the exact same 5 egress/cache-hit probes (`packet-capture-ring-store`, `timeseries-rollup-cache`, `route-policy-rib-table`, `orderbook-risk-collar-ledger`, `audio-patch-bay-matrix`) under both `direct` and `no-input-mutation-advice`. Naming all three ownership boundaries rescued all 5 egress failures (`egressOk: 5/10 -> 10/10`) while cutting cost per pass by **47.4% (`0.53x`)**.
3. **Why Model-Specific Prescription Matters (`HY4.1 Flash` vs `DeepSeek V4.1` / `Mistral 5 Nano`)**:
   On `Mistral 5 Nano`, `rust-three-boundary-ownership` swept **`10/10 (100%)`** at `-15.2%` lower cost per pass (`0.85x`, `+7 / -0` over `3/10` `direct`, held only because `no-input-mutation-advice` already reached `9/10`). Conversely, on `Tencent HY4.1 Flash`, lightweight `no-input-mutation-advice` already achieved `10/10 (100%)` via idiomatic deep-copy helpers, whereas prescriptive `structuredClone` guidance caused 2 multi-restore checkpoint leaks (`container-image-layer-index`, `feature-experiment-registry`)—confirming that Modulator should prescribe three-boundary ownership specifically to endpoints like `DeepSeek V4.1 Flash` while keeping lightweight functional-hygiene guidance on `HY4.1 Flash`.

## Limitations

- Single-class synchronous in-memory JavaScript modules (`10` tasks × `3` arms × `3` models = `90` cells, `repeats: 1`), omitting `meta/muse-ember-1.1` under the low-cost trio budget allocation.
- `structuredClone` detachment adds allocation cost proportional to payload size and requires manual serializer/copy adapters when state graphs contain non-cloneable function callbacks or I/O handles.

## Offline Reproduction & Verification

```bash
node research/interventions/aliasing-xor-mutability/check.mjs
node research/interventions/aliasing-xor-mutability/analyze.mjs
node research/trials/registry.mjs
```
