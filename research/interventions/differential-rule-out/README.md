# Differential rule-out matrix against symptomatic band-aid repairs

**Advance `differential-rule-out` over root-cause CoT only on `tencent/hy4.1-flash` (conditional follow-up required against silence); hold on `meta/muse-ember-1.1`, `deepseek/deepseek-v4.1-flash-1214`, and `mistralai/mistral-5-nano`.** Across 120 prospective calls (`$0.080154`, zero cutoffs, zero invalid replies), standard root-cause chain-of-thought (`root-cause-cot`) *worsened* premature diagnostic closure relative to `direct-fix` (full-contract passes fell from `32/40` to `27/40` as visible-only band-aid traps rose from `8/40` to `12/40`). Adding a three-candidate clinical disconfirmation matrix (`differential-rule-out`) cut band-aid traps in half (`12/40` to `6/40`) and recovered `31/40` passes, doubling HY4.1 Flash passes against `root-cause-cot` (`3/10` to `6/10`, `+3/-0` at `0.58x` cost per pass) while tying `direct-fix` (`6/10`) at `1.82x` cost per pass.

## Observed failure and evidence

[Earlier repair handoff trials](../heterotic-fresh-context-repair/trials/post-witness-surgical-relay/result.json) and [cognitive-forcing probe screens](../diagnosis-reset/README.md) showed that repair agents frequently stay anchored on an initial fault narrative. In disjoint calibration on 65–95 line stateful JavaScript modules (hierarchical bandwidth pipe rerouting and anti-affinity cluster pod swaps), affordable endpoints given a module contract, one failing bug-report trace, and three passing smoke tests cleared all four visible tests via localized edits or single-sided helper reuse while violating shared-ancestor conservation or dynamically lowered soft-cap invariants on unseen inputs. Every task in [`cases.mjs`](cases.mjs) includes an offline-verified decoy band-aid (`check.mjs`) that passes all four visible tests and fails the hidden invariant suite.

## Borrowed mechanism: clinical differential disconfirmation

Clinical diagnostic research by Elstein, Shulman, and Sprafka (*Medical Problem Solving*, 1978) and [Mamede et al. (*JAMA*, 2010)](https://doi.org/10.1001/jama.2010.1276) identifies **premature closure**—stopping diagnostic search once an obvious hypothesis explains the presenting complaint and agrees with confirming cues—as a leading source of diagnostic error. Reflective differential diagnosis counters closure by listing rival hypotheses and explicitly testing for findings that *disconfirm* each candidate. We borrow that external check structure for bug repair; the clinical analogy motivates an observable prompt protocol and makes no claim about internal model cognition.

## What changes for the agent and what stays fixed

All three arms in [`trials/symptomatic-bandaids/plan.json`](trials/symptomatic-bandaids/plan.json) receive the exact same contract, buggy module, failing bug report, and three passing smoke tests, and emit one fenced `js` implementation graded in an isolated `node:vm` sandbox:

- **`direct-fix`**: Output the repaired `js` function directly.
- **`root-cause-cot`** *(primary active control)*: Write a step-by-step root-cause analysis of why the failing test fails and verify the fix against the three passing smoke tests before emitting the `js` function.
- **`differential-rule-out`**: Enumerate three distinct candidate repairs (Candidate A = the most obvious localized fix or helper reuse clearing the visible failure; Candidates B and C = structural alternatives), construct one concrete disconfirming contract scenario per candidate to rule out band-aids, then emit the surviving `js` function.

## Predicted improvement and potential harm

We predicted `differential-rule-out` would lower the symptomatic band-aid trap rate (`passedVisible && !passedHidden`) and raise full-contract passes over `root-cause-cot`. Harm can arise in two ways: (1) output token overhead (`1.2x–4.0x`) raising cost per pass on routes whose built-in minimal/low reasoning already checks structural invariants, and (2) over-elaborate rewrites breaking a visible path that a simpler edit preserved.

## Trial results (`trials/symptomatic-bandaids`)

| Model (Pinned Route) | `direct-fix` Passes (Traps) | `root-cause-cot` Passes (Traps) | `differential-rule-out` Passes (Traps) | Paired vs `root-cause-cot` | Cost / Pass Ratio vs CoT | Total Model Spend | Decision |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Ember 1.1 (`meta`) | 8/10 (2) | 7/10 (3) | 7/10 (2) | +1 / -1 | 1.19x | $0.017555 | **hold** |
| HY4.1 Flash (`tencent/fp8`, `effort: none`) | 6/10 (4) | 3/10 (6) | 6/10 (2) | **+3 / -0** | **0.58x** | $0.007537 | **advance** |
| DeepSeek V4.1 Flash (`pareto-inference/fp8`) | 9/10 (1) | 8/10 (2) | 9/10 (1) | +1 / -0 | 1.37x | $0.032153 | **hold** |
| Mistral 5 Nano (`mistral/contributor`) | 9/10 (1) | 9/10 (1) | 9/10 (1) | +0 / -0 | 1.94x | $0.022908 | **hold** |
| **All 4 Routes Combined** | **32/40 (8)** | **27/40 (12)** | **31/40 (6)** | **+5 / -1** | — | **$0.080154** | 1 advance, 3 hold |

*(Traps = visible-only band-aids passing the bug report and all 3 smoke tests while failing hidden contract invariants. Zero invalid responses and zero cutoffs occurred across all 120 calls. Full per-call receipts live in [`observations.json`](trials/symptomatic-bandaids/observations.json) and [`result.json`](trials/symptomatic-bandaids/result.json).)*

### Key scientific takeaways

1. **Confirming root-cause CoT induced premature closure:** Asking models to explain the failing trace and verify against the three confirming smoke tests (`root-cause-cot`) *increased* symptomatic band-aid traps on three of four routes (`8/40 -> 12/40`), most starkly on non-thinking HY4.1 Flash (`4/10 -> 6/10` traps, passes dropping `6/10 -> 3/10`). Explaining why a localized patch satisfies visible tests reinforced commitment to the band-aid.
2. **Disconfirmation repaired CoT's confirmation bias, halving band-aid traps (`12/40 -> 6/40`):** On HY4.1 Flash, `differential-rule-out` recovered `+3/-0` tasks over `root-cause-cot` (`quota-forest-move`, `router-table-remount`, `breaker-pool-rebalance`) and lowered cost per pass by `42%` vs `root-cause-cot` (`$0.000520` vs `$0.000898`), meeting all pre-registered criteria against the primary CoT control (`passes >= direct-fix`). On `escrow-hold-capture`, however, almost every route across all three arms (`11/12` calls) fell into the post-`setFloor` hold-capture band-aid.
3. **Why unconditional first-pass deployment is NOT warranted:** Although `differential-rule-out` beat `root-cause-cot` (`31/40` vs `27/40`), `direct-fix` achieved `32/40` overall and tied `differential-rule-out` on HY4.1 Flash (`6/10` vs `6/10`, `+1/-1`) at `$0.000287` vs `$0.000520` per pass (`differential-rule-out` reduced HY4.1 band-aid traps from `4` to `2` while losing `2` visible passes on over-complicated edits). Routes with native internal reasoning (DeepSeek, Mistral, Ember) already solved `8–9/10` directly. Thus, differential disconfirmation should only be tested next as a *post-failure escalation* (after a fast direct patch fails a test or invariant check), never as an unconditional first-turn wrapper.

## Limitations and offline reproduction

Tasks are single-file 65–95 line JavaScript state machines evaluated in one turn without interactive test execution (`repeats: 1`, 10 tasks per arm). Run offline checks from the repository root:

```sh
node research/interventions/differential-rule-out/check.mjs
node research/interventions/differential-rule-out/analyze.mjs
node research/trials/registry.mjs
```
