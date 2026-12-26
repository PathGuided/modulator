# Pat Helland Outer RPC Idempotency & Fencing Envelope

## What failure did you observe, and where is the evidence?

When coding models synthesize stateful distributed services exposing **multiple distinct mutation RPC methods** (`6` RPC methods per service + read inspector + transactional `drainOutbox()`) under realistic at-least-once delivery—where network retries arrive with fresh transport headers (`env = { idempotencyKey, epoch, traceId, sentAtMs }`), nested request objects arrive with permuted key orders, callers reuse sealed keys across different RPC methods, and multi-entity transfers or multi-item batches encounter stale fencing epochs or transient backpressure—per-method reliability checks drift and inflate reasoning cost:

1. HY4.1 Flash passed nine benign workflows in each baseline arm. It passed the replay probe on four direct builds and three advice builds, and the fencing and rollback probe on eight builds in each arm. The retained probe flags identify failed checks without recording the cause.
2. Mistral 5 Nano spent $0.01645 on direct and $0.01941 on advice. Its advice reply for `rail-freight-yard-siding-rpc` reached the 24,000-token cutoff before grading.

## Which concept might explain the failure?

In [Life Beyond Distributed Transactions: An Apostate's Opinion](https://www.cidrdb.org/cidr2007/papers/cidr07p15.pdf) (Pat Helland, *CIDR*, 2007; revisited in *ACM Queue* 14(5), 2016) and Martin Kleppmann's [How to Do Distributed Locking / Designing Data-Intensive Applications](https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html) (2016):

1. **Outer Message-Envelope Separation (Helland 2007)**: At-least-once idempotency, request fingerprinting (separating mutable transport headers `traceId`/`sentAtMs`/`epoch` from immutable logical identity `{ method, req }`), receipt correlation (`replayed: true` preserving `originalTraceId` and `seq`), and selective sealing (`APPLIED` and `TERMINAL_REJECT` sealed; `TRANSIENT_RETRY` unsealed) belong to an **outer domain-agnostic envelope layer** evaluated *prior* to business or epoch state—so a retry arriving after state freezes or epochs advance still receives its sealed historical receipt.
2. **Monotonic Fencing & Atomic Copy-on-Write Staging (Kleppmann 2016)**: Unsealed requests touching one or more entities must verify `env.epoch >= entity.fencingEpoch` across **all** touched entities before any mutation, and execute business handlers transactionally (`structuredClone` working state committed with outbox emission only on `APPLIED`) so retriable or terminal rejections never leak partial `Set`/`Map` mutations or premature epoch advances.
3. **Additive Factoring ($O(M + K)$ vs $O(M \times K)$)**: Routing $M = 6$ RPC methods through one 4-stage `_executeRpc` middleware factors $K$ cross-cutting protocol invariants once instead of $M$ times.

- **Analogy**: Production RPC frameworks (gRPC interceptors, Envoy filters, Temporal/Kafka transactional outbox middleware) enforce envelope separation in compiled infrastructure code rather than per-service LLM generation.
- **Evidence tested here**: Comparing `helland-envelope-middleware` (`primary[1]`) against `distributed-retry-advice` (`primary[0]`) and `direct` tests whether prescribing a single 4-stage `_executeRpc` wrapper improves 4-probe pass rates and reduces reasoning token cost across 10 prospective 6-method RPC services.

## What exactly changes for the agent, at what moment, and what stays fixed?

- **What changes**: Pre-generation single-call prompt framing (`prompts.mjs`):
  - `direct`: service specification only.
  - `distributed-retry-advice` (`primary[0]`): appends a 1-sentence distributed-reliability checklist across all RPC methods.
  - `helland-envelope-middleware` (`primary[1]`): instructs the model to route all 6 mutation RPCs through one shared private `this._executeRpc(methodName, env, touchedIds, req, handlerFn)` executing in 4 ordered stages: (1) transport-independent `{ method, req }` key-sorted canonical JSON fingerprint & replay/conflict lookup first, (2) multi-entity monotonic fencing gate second, (3) `structuredClone` copy-on-write transactional handler third (forbidding `JSON.parse(JSON.stringify(...))` over `Map`/`Set`), and (4) selective `APPLIED`/`TERMINAL_REJECT` receipt sealing + detached egress fourth.
- **At what moment**: Single independent generation call (`1` call per cell across all three arms).
- **What stays fixed**: Identical 10 6-method RPC specifications (`tasks-part1.mjs`, `tasks-part2.mjs`), identical 3 pinned low-cost OpenRouter endpoints (`tencent/fp8`, `pareto-inference/fp8`, `mistral/contributor`, `allow_fallbacks: false`), identical reasoning effort (`none` on HY4.1 Flash and DeepSeek V4.1 Flash; `minimal` on Mistral 5 Nano), `temperature: 0`, `max_tokens: 24000`, and an identical 4-probe IIFE-isolated `node:vm` grader (`grader.mjs`, verified in `check.mjs` across 40 positive oracle probes + 20 negative header-leak / method-collision trap checks).

## What improvement do you predict? Where could the same intervention cause harm?

- **Prediction**: Pre-registered in `trials/rpc-envelope-fencing-isolation/plan.json` (`planHash = 513da842813e86678888d932fe71620d267ba3712b8710a9317f6c0daff67e60`): `>= 2` net valid task gains (`minImprovedTasks: 2`, `maxLosses: 1`) over `distributed-retry-advice` at `<= 1.35x` cost per pass while remaining non-inferior to `direct`.
- **Where it could cause harm**:
  1. **Task-level variance on `effort: none` models**: While `helland-envelope-middleware` achieved `10/10` benign, `10/10` conflict, and `10/10` fencing/rollback passes on `HY4.1 Flash` (`+4 valid / -2` vs `advice`, `+3 / -0` vs `direct`), `2` paired losses on `replayPrecedenceOk` exceeded `maxLosses: 1`, holding the intervention on `HY4.1 Flash`.
  2. **Ceiling overhead on strong `direct` routes & copy-on-write memory cost**: When a model already achieves `10/10` (`DeepSeek V4.1` with lightweight advice, `Mistral 5 Nano` `direct`), prescriptive middleware adds prompt tokens (`+3.8%` cost on DeepSeek vs `advice`, though `-34.9%` cheaper per pass on Nano in this trial), and full `structuredClone(this.entities)` copy-on-write staging does not scale to large in-memory heaps without structural sharing or database transactions.

---

## Trial Results (`trials/rpc-envelope-fencing-isolation/`)

Pre-registered prospective 10-service benchmark (`4` orthogonal probes/service = `120` planned probes per arm, `repeats: 1`, `90` total cells, `0` invalid replies, total spend **`$0.087900`** against `$0.20` budget).

### Paired Scorecard & Four-Probe Decomposition

Direct and middleware each ran 120 probes. Advice ran 116 because the Mistral cutoff skipped all four probes for one build. The table counts passing probes across all assigned builds. Each complete reply is graded across `[Benign, Replay+HeaderIsolation, CrossMethodConflict, MultiEntityFencing+BatchRollback]`; `mark === 'P'` requires all four probes to pass.

| Model (Pinned Provider, Effort) | `direct` | `distributed-retry-advice` (`primary[0]`) | `helland-envelope-middleware` (`primary[1]`) | Probes (`direct` $\to$ `advice` $\to$ `helland`: Benign / Replay / Conflict / Fence+Rollback) | Paired $\Delta$ vs `advice` (vs `direct`) | Cost / Pass (`advice` $\to$ `helland`, Ratio) | Decision |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` (`tencent/fp8`, `none`) | `2/10` (`$0.00506`) | `3/10` (`$0.00495`) | **`5/10`** (`$0.00476`) | `9/4/10/8` $\to$ `9/3/9/8` $\to$ **`10/5/10/10`** | **`+4 / -2`** (`+3 / -0`) | `$0.001651` $\to$ **`$0.000953`** (**`0.58x`**) | **`hold`** *(maxLosses=1)* |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`, `none`) | `9/10` (`$0.00784`) | **`10/10`** (`$0.00755`) | **`10/10`** (`$0.00784`) | `10/9/10/10` $\to$ **`10/10/10/10`** $\to$ **`10/10/10/10`** | `+0 / -0` (`+1 / -0`) | `$0.000755` $\to$ `$0.000784` (`1.04x`) | **`hold`** *(ceiling tie)* |
| `mistralai/mistral-5-nano` (`mistral/contributor`, `minimal`) | **`10/10`** (`$0.01645`) | `9/10` (`$0.01941`, `1 C`) | **`10/10`** (`$0.01403`) | **`10/10/10/10`** $\to$ `9/9/9/9` $\to$ **`10/10/10/10`** | `+0` valid (`+1` C$\to$P) `/ -0` (`+0 / -0`) | `$0.002157` $\to$ **`$0.001403`** (**`0.65x`**) | **`hold`** *(ceiling/cutoff)* |
| **Pooled (30 builds / arm)** | **`21/30` (`70.0%`)** | **`22/30` (`73.3%`)** | **`25/30` (`83.3%`)** | `29/23/30/28` $\to$ `28/22/28/27` $\to$ **`30/25/30/30`** | **`+4` valid (`/ +5` raw) `/ -2`** (`+4 / -0`) | `$0.001451` $\to$ **`$0.001065`** (**`0.73x`**) | **3 `hold`** |

### Key Mechanistic Findings

1. **`30/30 (100%)` Fencing, Batch-Rollback, Cross-Method Conflict, and Benign Functional Reliability Under Outer Middleware**:
   Across all 30 `helland-envelope-middleware` builds (`30/30` `structuredClone` adoption vs `0/30` on `direct` and `0/30` on `distributed-retry-advice`), **benign functional correctness (`30/30`), cross-method identical-payload conflict detection (`30/30`), and multi-entity monotonic fencing + `Set`/`Map` batch rollback (`30/30`) achieved 100.0% pass rates across every model and every service**, with **zero paired losses against `direct` (`+4 / -0` pooled)**.
2. **Lower measured cost and elapsed time on Mistral 5 Nano**
   Middleware passed 10/10 tasks at $0.01403 and 373.6 seconds total. Advice passed 9/10 at $0.01941 and 507.6 seconds including the cutoff. Middleware cost 34.9% less per pass and took 26.4% less time. The trial did not measure how the model divided its reasoning among handlers.
3. **Honest Pre-Registered `hold` Diagnostics**:
   On `HY4.1 Flash`, `helland-envelope-middleware` doubled `direct` passes (`2/10 -> 5/10`, `+3 / -0`, `-62.3%` cost/pass) and beat `distributed-retry-advice` (`3/10 -> 5/10`, `+4 valid / -2`, `-42.3%` cost/pass), holding strictly on `losses: 2 > maxLosses: 1` due to `replayPrecedenceOk` variability (`5/10`), while `DeepSeek V4.1` and `Mistral 5 Nano` saturated `10/10`.

## Limitations

- The rollback probes use single-item batches. Only two services explicitly check the replayed sequence number, and none compare replayed views. A pass covers the specific assertions in the four probes.
- In-memory single-class JavaScript RPC simulations (`10` tasks × `3` arms × `3` models = `90` cells, `repeats: 1`), omitting `meta/muse-ember-1.1` under the low-cost trio allocation.
- `DeepSeek V4.1` (`9/10` `direct`, `10/10` `advice`) and `Mistral 5 Nano` (`10/10` `direct`) reached accuracy ceiling on single-file 6-RPC synthesis; harder multi-file brownfield repositories (`10+` routes across separate controller/repository files) are required to test accuracy lift above ceiling on those two routes.

## Offline Reproduction & Verification

```bash
node research/interventions/helland-fencing-envelope/check.mjs
node research/interventions/helland-fencing-envelope/analyze.mjs
node research/trials/registry.mjs
```
