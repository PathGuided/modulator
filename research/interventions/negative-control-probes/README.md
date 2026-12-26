# Epidemiological negative-control probes against collateral repair regressions

**Hold `negative-control-pair` across all four pinned routes.** Across 120 prospective calls (`$0.065126`, zero cutoffs, one invalid fence on `positive-repro-trace`), full-contract passes were identical across `direct-fix` (`35/40`), `positive-repro-trace` (`35/40`), and `negative-control-pair` (`35/40`). When the complete boundary contract was supplied inline alongside a single-file policy function, all four routes already enforced nearly every guard clause on `direct-fix` (`8–9/10`), leaving little room for improvement. The negative-control arm cost `1.33x–2.58x` as much per pass as `direct-fix` (though costing `13–16%` less per pass than `positive-repro-trace` on Ember and DeepSeek).

## Observed failure and evidence

During bug repair after a failing witness or user ticket, coding agents sometimes clear the failing case by widening or reordering a guard over-broadly, shifting behavior on nearby inputs that share surface attributes with the bug report without sharing its causal trigger. In our disjoint scratch calibration (`cal3-2b-webhook-ssrf-host`), three of four pinned endpoints cleared a trailing-dot `:8080` HTTP allowlist bug report and three smoke tests while inverting URL-syntax vs. default-port precedence on nearby negative controls. Earlier [contrastive-case test-selection screens](../contrastive-cases/README.md) similarly motivated testing near-miss pairs when two rules agree on simple examples. Every task in [`cases.mjs`](cases.mjs) contains an offline-verified over-broad decoy patch (`check.mjs`) that passes the bug report, all three smoke tests, and positive-generalization variants while failing epidemiological negative controls.

## Borrowed mechanism: causal epidemiological negative controls

[Lipsitch, Tchetgen Tchetgen, and Cohen (*Epidemiology*, 2010)](https://doi.org/10.1097/EDE.0b013e3181d61e54) formalized **negative controls** to detect confounding and bias in observational studies: a negative-control exposure or population reproduces the confounding covariates of the primary comparison without the hypothesized causal mechanism, so any observed shift signals bias. Transferred as an observable pre-patch protocol for bug repair (an analogy for prompt structure, not a model of internal reasoning), the agent constructs two paired inputs matching every surface attribute of the failing bug report except flipping one causal contract condition so the pre-patch branch must remain preserved.

## What changes for the agent and what stays fixed

All three arms in [`trials/collateral-regressions/plan.json`](trials/collateral-regressions/plan.json) receive the identical contract, buggy JavaScript function, one failing bug report, and three passing smoke tests, and output one fenced `js` implementation graded in an isolated `node:vm` sandbox:

- **`direct-fix`**: Emit the repaired `js` function directly.
- **`positive-repro-trace`** *(primary active control)*: Construct two additional positive reproduction inputs that also trigger the reported bug, trace the proposed fix across them and the three smoke tests, then emit the `js` function.
- **`negative-control-pair`**: Construct two paired negative controls matching all surface attributes of the bug report except flipping one causal contract condition so the opposite/pre-patch branch must stay preserved, trace the proposed fix across the bug report and both negative controls, then emit the `js` function.

## Predicted improvement and potential harm

We predicted `negative-control-pair` would catch over-broad guard relaxations and precedence inversions missed by confirming `positive-repro-trace` examples (`collateralShift`: `passedVisible && !passedNegCtrl`). Potential harms include extra token spend when the inline specification already makes boundaries obvious, or over-tightening a guard and breaking a legitimate branch.

## Trial results (`trials/collateral-regressions`)

| Model (Pinned Route) | `direct-fix` Passes (Shifts) | `positive-repro-trace` Passes (Shifts) | `negative-control-pair` Passes (Shifts) | Paired vs `positive-repro-trace` | Cost / Pass Ratio vs Pos-Repro | Total Model Spend | Decision |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Ember 1.1 (`meta`) | 9/10 (1) | 8/10* (1) | 9/10 (1) | +0 / -0 valid (+1 vs `I`) | 0.87x | $0.012472 | **hold** |
| HY4.1 Flash (`tencent/fp8`, `effort: none`) | 8/10 (1) | 9/10 (1) | 8/10 (2) | +0 / -1 | 1.15x | $0.006266 | **hold** |
| DeepSeek V4.1 Flash (`pareto-inference/fp8`) | 9/10 (1) | 9/10 (1) | 9/10 (1) | +0 / -0 | 0.84x | $0.030771 | **hold** |
| Mistral 5 Nano (`mistral/contributor`) | 9/10 (1) | 9/10 (1) | 9/10 (1) | +0 / -0 | 1.01x | $0.015617 | **hold** |
| **All 4 Routes Combined** | **35/40 (4)** | **35/40 (4)** | **35/40 (5)** | **+0 / -1 valid** | — | **$0.065126** | 4 hold |

*(*Ember `positive-repro-trace` had one invalid extraction `I` on `merge-patch-acl` due to an inline triple-backtick inside prose; recovered `I -> P` pairs are excluded from `validGains` by `decisions.mjs`. Zero length cutoffs occurred across all 120 calls. Full receipts live in [`observations.json`](trials/collateral-regressions/observations.json) and [`result.json`](trials/collateral-regressions/result.json).)*

### Key scientific takeaways

1. **Inline explicit policy contracts eliminated baseline collateral errors on 9 of 10 tasks:** Unlike [coupled stateful invariant repairs](../differential-rule-out/README.md) (where unguided CoT increased symptomatic band-aid traps to `12/40`), pure policy/guard modules with explicit clause-by-clause contracts in the prompt (`jwt-audience-leeway`, `semver-hotfix-gate`, `glob-secret-ignore`, `retry-backoff-classifier`, `csv-formula-escape`, `oauth-redirect-match`, `feature-flag-override`, `ingress-health-exempt`) were solved `100%` of the time across all four models and all three arms.
2. **One shared specification-boundary miss accounted for 12 of 13 collateral shifts:** Every route and arm (`12/12` calls) failed the hidden negative control on `tenant-cache-purge`, which included a synthetic cache entry whose literal `tenantId` was `"*"` tested against a `tenant_admin` request passing `tenantId: "*"` (`entry.tenantId === req.tenantId` matched literal `"*"` because the contract text did not explicitly forbid `"*"` as a tenant identifier for `tenant_admin`). We preserve the pre-registered grader unmodified and treat this uniform `0/12` outcome as a specification-ambiguity artifact rather than model error. The only genuine behavioral divergence occurred on `merge-patch-acl` for HY4.1 Flash (`direct-fix` failed visible tests, `positive-repro-trace` passed all tests, and `negative-control-pair` cleared visible tests while missing parent-null deletion of an immutable child path).
3. **Why negative-control probes belong in multi-file repository builds rather than inline-spec prompts:** In real repositories, collateral constraints are rarely pasted above the target function—they live implicitly in callers and adjacent modules. Unexecuted prose negative controls add `1.33x–2.58x` cost over `direct-fix` when the spec is already inline. Future trials should test having the agent *execute* two paired negative-control assertions against the live test runner on multi-file repositories where collateral invariants must be discovered from surrounding code.

## Limitations and offline reproduction

Each model made one single-turn repair per task and arm across ten JavaScript functions, without interactive test execution. Excluding the ambiguous `tenant-cache-purge` task leaves 35/36 passes per arm. On the remaining nine tasks, HY4.1 Flash scored 8/9 with `direct-fix` and `negative-control-pair`, and Ember scored 8/9 with `positive-repro-trace`. All other model and arm combinations scored 9/9. The registered scores include all ten tasks.

Run offline checks from the repository root:

```sh
node research/interventions/negative-control-probes/check.mjs
node research/interventions/negative-control-probes/analyze.mjs
node research/trials/registry.mjs
```
