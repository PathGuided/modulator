# Tarjan three-color post-order memoization for cyclic and diamond hierarchies

## 1. What failure does this target?

When synthesizing recursive graph and hierarchy evaluators—configuration `extends` resolvers, build-target failure rollups, RBAC allow/deny inheritance, spreadsheet cell formulas, JSON-Schema `$ref`/`allOf` intersections, virtual filesystem symlink quotas, feature-flag prerequisite DAGs, ECMAScript `export *` wildcard resolvers, workflow critical-path slack schedules, and multi-level BOM cost rollups—workhorse coding models systematically exhibit three coupled recursion failures:

1. **Unvisited infinite recursion / stack overflow** on back-edge cycles (`A -> B -> A` or stem-into-cycle `S -> A -> B -> A`).
2. **Exponential `O(2^D)` diamond blowup** when passing per-path `new Set(ancestors)` clones down recursive calls without post-order memoization (traversing $2^{28} = 268\text{M}$ paths in a chain of 28 simple diamonds and timing out `> 350ms`).
3. **1-state `visited` false-cycle misclassification & exception state corruption** when using a single `visited` set (treating benign multi-parent diamond cross-edges as cycles) or throwing uncaught cycle exceptions that leave ancestor `VISITING` markers dirty across subsequent queries in the same call.

## 2. What runtime intervention is applied?

Transfers **Robert Tarjan's (1972, *SIAM J. Comput.*) 3-Color Depth-First Visitation Invariant** (`0 = UNVISITED`, `1 = VISITING` active ancestor grey-set, `2 = VISITED` completed post-order black-set) paired with a call-scoped post-order `memo` map:

- Entering `evalNode(u)` checks node existence first, returns the specification's cycle-error value immediately if `color.get(u) === 1` (`VISITING` back-edge, without throwing uncaught exceptions across dirty frames), and returns `memo.get(u)` in $O(1)$ if `color.get(u) === 2` (`VISITED` shared diamond/cross-edge, cloning mutable collections only when mutating locally).
- Otherwise `evalNode(u)` sets `color.set(u, 1)`, evaluates outgoing dependencies in exact specification order, records `memo.set(u, result)` and transitions `color.set(u, 2)` on every post-order return path, guaranteeing $O(V + E)$ vertex/edge traversal across cyclic graphs and deep shared diamond DAGs.

## 3. How is the active control matched?

Trial `trials/cyclic-diamond-dag-resolution/` (`planHash: de85f1b961bcbb97da0066cab7c8604f5c73c12e5ec96f2c9fc8a89fe8981e2e`, total spend `$0.0361` / `$0.14` budget across `90` single-call builds) evaluates three arms across 10 disjoint domain hierarchy/DAG tasks (61 test cases per task including a 28-layer shared diamond scale case with a `350ms` VM timeout per case) on the 3 low-cost pinned OpenRouter endpoints:

- **`direct` (`primary[0]`):** Exact problem specification and function signature only.
- **`cycle-safe-recursion-advice` (matched-attention active prose control):** Adds a 1-sentence defensive cue (*"Guard carefully against circular references/cycles and redundant work on large shared graphs so traversal stays fast and cycle-safe"*) without prescribing Tarjan's 3-color state machine.
- **`tarjan-three-color-postorder` (`primary[1]` treatment):** Injects the explicit 3-paragraph Tarjan `0/1/2` (`UNVISITED / VISITING / VISITED`) + post-order `memo` discipline.

The frozen plan describes 57 nodes. The fixtures actually contain 85 nodes (three per layer plus a terminal), or 86 for the symlink and bill of materials tasks. A simple chain has $2^{28}$ paths. Additional edges in some tasks change the path count.

### Paired Per-Model Outcomes (`trials/cyclic-diamond-dag-resolution/`)

| Model | `direct` (`primary[0]`) | `cycle-safe-recursion-advice` | `tarjan-three-color-postorder` (`primary[1]`) | Valid `F->P` vs Direct | Valid `F->P` vs Advice | Verdict |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` | **`8/10`** (`FFPPPPPPPP`, `$0.0012`) | **`8/10`** (`FPPPPPPFPP`, `$0.0013`) | **`8/10`** (`PFPPPPPFPP`, `$0.0015`) | `+1 / -1` | `+1 / -1` | **`hold`** |
| `deepseek/deepseek-v4.1-flash-1214` | `5/10` (`FPPFFFPFPP`, `$0.0020`) | **`10/10`** (`PPPPPPPPPP`, `$0.0024`) | `8/10` (`PPPPPFPFPP`, `$0.0025`) | **`+3 / -0`** | `+0 / -2` | **`hold`** *(active-control gate)* |
| `mistralai/mistral-5-nano` | **`8/10`** (`PPPFPPPFPP`, `$0.0046`) | **`8/10`** (`PCPPPPPPPF`, `$0.0104`) | **`8/10`** (`PPPPPPPFPF`, `$0.0102`) | `+1 / -1` | `+0 / -1` | **`hold`** |
| **Pooled (30 builds / arm)** | **`21/30`** (`$0.0078`) | **`26/30`** (`$0.0141`) | **`24/30`** (`$0.0142`) | | | |

### Failure-Mode & Active-Control Mechanistic Audit

| Model | Arm | 28-Layer Diamond Timeouts | Other Runtime Errors or Timeouts | Domain Functional Mismatches | `24k` Token Cutoffs |
| :--- | :--- | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` | `direct` / `advice` / `tarjan` | `0` / `0` / **`0`** | `1` / `2` / **`0`** | `1` / `0` / `2` | `0` / `0` / `0` |
| `deepseek/deepseek-v4.1-flash-1214` | `direct` / `advice` / `tarjan` | **`5`** / **`0`** / `1` | `0` / `0` / `0` | `0` / **`0`** / `1` | `0` / `0` / `0` |
| `mistralai/mistral-5-nano` | `direct` / `advice` / `tarjan` | `1` / **`0`** / **`0`** | `0` / `0` / `0` | `1` / `1` / `2` | `0` / `1` / **`0`** |
| **Pooled (30 builds / arm)** | `direct` / `advice` / `tarjan` | **`6`** / **`0`** / `1` | `1` / `2` / **`0`** | `2` / **`1`** / `5` | `0` / `1` / **`0`** |

1. **Advice and traversal on DeepSeek.** All five direct failures were timeouts on `diamond_scale_28`. The template improved the score from 5/10 to 8/10 (+3/-0, 0.80× the direct cost per pass). The one-sentence reminder reached 10/10. This is consistent with a benefit from drawing attention to shared work. One build per task cannot establish what the model knew or why it chose a particular algorithm.
2. **Two Subtle Side-Effects of Prescriptive `memo.set(u, result)` Templates:** Code audit of DeepSeek's 2 failures under `tarjan-three-color-postorder` uncovered two concrete implementation pitfalls when instructing models to *"record `memo.set(u, result)` for propagated child error/cycle records"*:
   - **Node-identity envelope leakage (`module-wildcard-reexport-resolver`):** Storing `{ modId: u, status: "CIRCULAR_REEXPORT" }` directly inside `memo` and propagating `result = childErrorResult` caused parent `"M0"` to emit `{ modId: "M1", status: "CIRCULAR_REEXPORT" }` with its child's ID (`memo` must store node-agnostic payloads and attach `modId: u` at query projection).
   - **Exponential payload growth inside $O(V + E)$ memoized nodes (`symlink-quota-canonical-tree`):** Even with `color` + `memo` visiting each vertex once, storing `reachable: [u]` as an un-deduplicated `Array` concatenated from children (`reachable.push(...child.reachable)`) instead of a deduplicated `Set` caused the *memoized value size* to double at each diamond layer ($2^{28}$ array elements).
3. **Runtime errors on Tencent.** Direct, advice and the template recorded 1, 2 and 0 runtime errors respectively. The messages describe missing `keys` methods and non-iterable exports. These errors alone cannot identify a cycle as the cause. Each arm passed 8/10 tasks.

## 4. What is the decision rule and status?

All three endpoints record **`hold`**:
- **`deepseek/deepseek-v4.1-flash-1214` — `hold` (`status: promising` vs `direct`, gated by active control):** `+3/-0` vs `direct` (`5/10 -> 8/10`, `-20.3%` cost-per-pass), held per our pre-registered active-control gate because 1-sentence `cycle-safe-recursion-advice` scored `10/10` (`$0.0024`). Next step: evaluate `cycle-safe-recursion-advice` directly as `primary[1]` on a holdout DAG/cycle suite.
- **`tencent/hy4.1-flash` — `hold` (`status: inconclusive`):** `8/10` across all 3 arms (`+1/-1` vs `direct`, zero runtime errors with the template).
- **`mistralai/mistral-5-nano` — `hold` (`status: inconclusive`):** `8/10` across all 3 arms (`+1/-1` vs `direct`, `0` cutoffs vs `1` cutoff in `advice`, at `2.21x` direct billed cost).

## Nearby Reversal Regime

Tarjan node-keyed post-order memoization (`memo.get(u)`) assumes a node's value is a **pure function of its intrinsic outgoing subgraph** (context-free monotone dataflow). In **path-dependent or caller-scoped graph queries**—such as shortest simple path under a remaining hop/cost budget, cycle-free simple-path enumeration, or dynamic lexical/caller-scoped variable overrides passed *down* from parent to child—a node's evaluation depends on the incoming path prefix or caller context, so keying `memo` solely by `nodeId` would unsoundly conflate distinct caller contexts.

## Offline Verification

These commands use local reference programs and stored grades. The frozen VM grader assumes trusted code. A missing return can throw during mismatch formatting.

```bash
node research/interventions/tarjan-three-color-traversal/check.mjs
node research/interventions/tarjan-three-color-traversal/analyze.mjs
```
