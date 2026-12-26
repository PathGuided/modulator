# Can Tarjan SCC grouping of interacting spec rules reduce partial-satisfaction failures?

**Retire on DeepSeek V4.1 and Mistral 5 Nano (1 loss each on event-dispatcher); hold on HY4.1 Flash and Muse Ember 1.1 (no change).** Across 32 prospective single-turn synthesis calls ($0.0094 total, 0 cutoffs), SCC-based rule grouping produced **0 gains and 2 losses** across 4 models × 4 tasks × 2 arms. The explicit 'simultaneous satisfaction' language did not improve accuracy and may mislead models on rules with subtle exception conditions.

**$0-LLM host-side graph analysis: parse spec rules, build an interaction graph (edges = shared trigger situations), compute strongly connected components via Tarjan's algorithm (1972), and present interacting rules as explicit groups with simultaneous-satisfaction language.**

## Failure observed and prior evidence

Prior experiments on calibrated benchmark tasks (private agent-eval-benchmarks FINDINGS.md) established:

- **Finding 13**: Most clean failures (40/59) are "one stated requirement implemented wrongly in otherwise finished work."
- **Finding 14**: One task's 10/10 failures shared a single defect: *two spec rules that both apply when the last pending command settles*. Each failing run kept one rule and broke the other; both passing runs kept both. This is the **partial-satisfaction pattern**: models satisfy some rules in an interacting cluster while violating others.
- **Finding 46 (E9)**: Naming the right spec section fixes 12/22 vs 0/22 for a wrong section. **Location is the bottleneck, not repair ability.**
- **Finding 42**: 98/119 failures had passing self-tests — models don't know they failed.

The partial-satisfaction pattern suggests that models treat spec rules as independent checklist items. When two rules interact (apply in the same situation), models may satisfy one while violating the other because the interaction is not explicitly called out.

## Borrowed mechanism: analogy versus evidence

**Tarjan's strongly connected components algorithm (Robert Tarjan, 1972)**: A linear-time algorithm for finding maximal subgraphs where every node is reachable from every other node. In compiler theory, SCCs of a control-flow graph identify loops; in dataflow analysis, SCCs of a dependency graph identify mutually recursive computations that must be solved together (Kildall's monotone framework).

The transfer to spec analysis: build a graph where nodes are spec rules and edges connect rules that share a **trigger situation** (a condition under which both rules apply). SCCs with >1 node identify **rule clusters that must be satisfied simultaneously**. Presenting these clusters explicitly — rather than as independent checklist items — should reduce partial-satisfaction failures.

This is an engineering analogy, not a claim about model internals. The question is whether SCC-based rule grouping in the prompt improves implementation accuracy.

## What changes for the agent and what stays fixed

Two arms use identical model routes, sampling parameters (`temperature: 0.2`, `max_tokens: 24000`), output contract (single fenced JavaScript block), and independent `node:vm` hidden verification:

- **`flat-rules` (control):** All spec rules listed individually under `### Rule N: <id>` headers. No interaction grouping.
- **`scc-grouped` (candidate):** Rules grouped by Tarjan SCC analysis. Rules sharing trigger situations are presented under `### Interacting Rule Group [A + B + C]` headers with explicit language: *"These rules can apply simultaneously in the same situation. Your implementation must satisfy all of them at the same time — satisfying one while violating another is a bug."* Non-interacting rules remain as individual entries.

**Held constant:** task specifications, rule texts, model routes, sampling parameters, turn structure, grading.

**Predicted gain:** `scc-grouped` reduces partial-satisfaction failures by making rule interactions explicit. Models that would otherwise satisfy rule A while violating interacting rule B are prompted to consider them together.

**Predicted harm regime:** When rules are independent (singleton SCCs), the grouping adds no information and may add prompt length. When the interaction graph is incorrectly annotated (false positive edges), models may over-engineer to satisfy non-interacting rules simultaneously, increasing complexity and cutoff risk.

## Trial design (`trials/scc-grouping`)

Four original JavaScript modules, each with 4 spec rules where 3+ rules share trigger situations (forming one interaction cluster) and the buggy reference implementation exhibits the partial-satisfaction pattern (satisfies 3 rules, violates the interacting one):

| Task | Interacting rules | Partial-satisfaction bug |
|------|-------------------|--------------------------|
| `workflow-state-store` | listener-new-state ↔ confirmation-visibility | Listeners called before state update (see old state) |
| `cache-ttl-invalidation` | set-refreshes-ttl ↔ ttl-expiration | set() refuses to refresh expired-but-unaccessed entries |
| `rate-limiter-quota-interaction` | atomic-consumption ↔ global-quota + per-user-quota | Non-atomic: global token lost on user-bucket rejection |
| `event-dispatcher-cancellation` | cancellation ↔ priority-ordering | cancel() blocks same-priority handlers (should only block lower) |

See [`scc.mjs`](scc.mjs) for the Tarjan SCC implementation, [`services.mjs`](services.mjs) for task definitions and graders, and [`check.mjs`](check.mjs) for offline verification.

## Prospective results (`trials/scc-grouping`)

The [frozen plan](trials/scc-grouping/plan.json) (`planHash`: `dfe4441c...`) evaluated 4 original JavaScript modules across all 4 pinned OpenRouter endpoints (32 calls, $0.0094, 0 cutoffs).

| Model | flat-rules | scc-grouped | Δ | Verdict |
|-------|-----------|-------------|---|---------|
| `tencent/hy4.1-flash` | 3/4 | 3/4 | 0 | **hold** |
| `deepseek/deepseek-v4.1-flash-1214` | 3/4 | 2/4 | −1 | **retire** |
| `mistralai/mistral-5-nano` | 3/4 | 2/4 | −1 | **retire** |
| `meta/muse-ember-1.1` | 2/4 | 2/4 | 0 | **hold** |

### Per-task analysis

| Task | flat-rules | scc-grouped | Notes |
|------|-----------|-------------|-------|
| `workflow-state-store` | 0/4 | 0/4 | Too hard — async listener timing in single-turn synthesis; all models fail at step 0 regardless of grouping |
| `cache-ttl-invalidation` | 4/4 | 4/4 | Ceiling — all models pass regardless of grouping |
| `rate-limiter-quota-interaction` | 4/4 | 4/4 | Ceiling — all models pass regardless of grouping |
| `event-dispatcher-cancellation` | 3/4 | 1/4 | **Harm** — DeepSeek and Mistral went from PASS to FAIL (throw-mismatch at step 1). The 'simultaneous satisfaction' language may have confused cancellation semantics: cancel() should block lower-priority but NOT same-priority handlers |

### Why the intervention failed

1. **Ceiling/floor effects**: 2 of 4 tasks were too easy (all models pass) and 1 was too hard (all models fail), leaving only 1 task (event-dispatcher) with room for differentiation.
2. **Language mismatch**: The 'must satisfy all of them at the same time' framing is accurate for rules that genuinely conflict, but misleading for rules with exception conditions (e.g., 'cancel blocks lower-priority handlers' has an implicit 'but not same-priority' exception). The SCC grouping strips this nuance.
3. **Single-turn limitation**: The partial-satisfaction pattern observed in prior research (Finding 14) occurred in multi-turn build sessions where models iteratively refine code. Single-turn synthesis may not exhibit the same failure mode.

### What would need to be true for this to work

- Tasks at the right difficulty (not ceiling, not floor)
- Rules with genuine symmetric interactions (no exception conditions)
- Multi-turn repair sessions where models actually exhibit partial-satisfaction
- More precise interaction language that preserves exception conditions

## Offline reproduction

```sh
node research/interventions/scc-rule-interactions/check.mjs
node research/interventions/scc-rule-interactions/analyze.mjs
node research/trials/registry.mjs
```
