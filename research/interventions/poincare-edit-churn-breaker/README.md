# `poincare-edit-churn-breaker`

## 1. What failure did you observe, and where is the evidence?

In multi-turn bug-repair sessions across ESM workspaces (`16–19` files each) where a failing check (`test/public.test.mjs`) points to a symptom module `F` (`src/rating/quote-shipment.mjs`, `src/auth/rotate-refresh.mjs`, `src/returns/calculate-refund.mjs`, etc.) while a second coupled defect lives in an incoming pipeline importer or co-wired post-hook `N*` (`src/hooks/fuel-surcharge-hook.mjs`, `src/http/session-bridge.mjs`, `src/hooks/inventory-restock-hook.mjs`), weaker/low-effort models stall in unproductive multi-turn loops:

1. **Low-Effort Multi-Turn Stall on `tencent/hy4.1-flash` (`0/10` passes, `2` cutoffs, `35.3s` mean latency on `silent-churn-continuation`):** At `effortOverride: "low"`, `tencent/hy4.1-flash` read the workspace files (`collabVisited = 10/10`) yet failed to complete repairs within the 7-turn loop on all `10/10` tasks (`8` unresolved public test failures + `2` `32,768`-token reasoning cutoffs, `$0.01296` total spend).
2. **Prose Step-Back Nudges Slightly Regress Stronger Workhorses (`17/20 -> 15/20` on `DeepSeek` + `Mistral`):** Injecting a generic `[Modulator]` prose step-back reminder (`generic-step-back-prose-nudge`) on the same stall trigger rescued `tencent/hy4.1-flash` (`0/10 -> 4/10`, `-61.9%` spend), but caused `-1` net task regression on `deepseek/deepseek-v4.1-flash-1214` (`8/10 -> 7/10`) and `-1` regression on `mistralai/mistral-5-nano` (`9/10 -> 8/10`).

Evidence is recorded in [`trials/multiturn-multifile-churn-limit-cycle-breaker/observations.json`](trials/multiturn-multifile-churn-limit-cycle-breaker/observations.json) and [`result.json`](trials/multiturn-multifile-churn-limit-cycle-breaker/result.json) (`planHash: b002b3e6d6777923344404c7ae9bd436153b738f219399eb625a61b0bb9876a2`).

## 2. Which concept might explain the failure?

- **Limit-Cycle Recurrence & Requisite Variety:** Henri Poincaré (1890), *"Sur le problème des trois corps et les équations de la dynamique,"* *Acta Mathematica* 13, pp. 1–270 ([DOI: 10.1007/BF02392506](https://doi.org/10.1007/BF02392506)), and W. Ross Ashby (1956), *An Introduction to Cybernetics*, Ch. 11 (*The Law of Requisite Variety*). When a controller iterates inside a restricted state projection (re-editing `F` or scanning unrelated sibling directories while an incoming importer `M -> F` or co-wired hook `M -> P` distorts inputs/outputs), local feedback cannot stabilize the coupled two-module invariant unless the controller observes the unvisited coupled neighbor state and current diff delta.

**Analogy vs. evidence:** Notice that outgoing `import` statements inside `F` never name `F`'s *incoming* importers (`M -> F`), whereas a `$0-LLM` static workspace import scan computes both incoming importers and co-wired pipeline siblings in `< 2ms`. Whether surfacing that 1-hop unread collaborator radar outperforms both silent continuation and a matched-trigger generic prose nudge is tested below across 90 multi-turn sessions.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **When:** Mid-session `tool_result` turns (`stage: "build"`, `$0` extra LLM calls), firing at most twice per session (`cooldown: 2` turns) when the `$0-LLM` detector `shouldFireSubspaceStallDetector` observes an unresolved test failure AND either (a) an edited source file still fails `run_tests` (or `>= 2` edits landed on one file), or (b) `>= 3` non-green lookup/test turns elapsed while 1-hop collaborators remain unread.
- **What changes across arms:**
  1. `silent-churn-continuation` (`primary[0]`): Standard tool outputs with zero stall steering.
  2. `generic-step-back-prose-nudge` (matched-trigger active prose control): Appends a 1-sentence `[Modulator]` reminder to stop re-patching in isolation or browsing unrelated files and trace direct callers, callees, and pipeline wiring.
  3. `poincare-neighbor-delta-radar` (`primary[1]`): Appends a `$0-LLM` deterministic radar containing (a) live session `diff --stat` (`+ins -del` and edit count per file) and (b) top unread outgoing imports, incoming importers, and co-wired pipeline siblings ranked by shared failing-test identifiers with their exported function/const signatures.
- **What stays fixed:** The same 10 ESM workspaces, identical 3 pinned OpenRouter endpoints (`allow_fallbacks: false`, `effortOverride: "low"`, `maxTokens: 32768`, `temperature: 0.2`), identical 7-turn (`max 2` `read_file`/turn) workspace loop, and identical blind multi-scenario grading.

## 4. Prediction, Mandatory Transfer Gate & nearby reversal regime

### Mandatory Transfer Gate Audit
1. **Exact Modulator Integration Point:** Pure detector `edit_or_lookup_subspace_stall` in [`src/detectors/universal-build.mjs`](../../../src/detectors/universal-build.mjs) (alongside `single_lookup_streak` and `tests_regressed_twice`), fact builder in `src/adapters/pi/pi-hooks.mjs` / `src/transforms/`, and per-family activation in [`src/config/family-policy.mjs`](../../../src/config/family-policy.mjs).
2. **100% Repo-Agnostic Observable Trigger:** Uses only tool names/paths (`read_file`, `edit_file`, `run_tests`), exit codes, session `git diff --stat`, static ESM `import`/`export` edges, and identifier overlap with test output.
3. **Multi-file repairs.** The seven-turn loop used 10 workspaces with 176 initial files in total. The reference solutions change the symptom module and a collaborator. The grader accepts any repair that passes the public and blind checks.
4. **3-Mutant Grader Audit (`check.mjs`):** Deterministically verifies `10/10` clean reference solutions pass (`100%`), `30/30` multi-file mutants (including symptom-only and collaborator-only partial fixes) fail (`0%`), and `10/10` `$0-LLM` radar outputs surface the true coupled collaborator in `topPaths`.

- **Prediction vs. empirical outcome:** `poincare-neighbor-delta-radar` cleared all pre-registered `primary` advancement thresholds on `tencent/hy4.1-flash` against `silent-churn-continuation` (`0/10 -> 3/10`, `+3` valid `F->P` gains, `0` losses, `-$0.00039`/attempt, `-5.95s` mean latency), and avoided the `-1` regressions that `generic-step-back-prose-nudge` caused on `DeepSeek V4.1` (`8/10` vs `7/10`) and `Mistral 5 Nano` (`9/10` vs `8/10`). However, because `generic-step-back-prose-nudge` scored `4/10` (`$0.00495`) on `tencent/hy4.1-flash` and `DeepSeek`/`Mistral` were already at `8/10`–`9/10` ceiling via top-level barrel `src/index.mjs` discovery, all three models are recorded as **`hold`**.
- **Where it causes harm (nearby reversal regime):** Architectures where cross-module coupling occurs via dynamic string-based reflection, external database triggers, or untyped environment variables with zero static `import` path connecting the modules (where static `1`-hop import neighbours steer attention away from the true non-import boundary).

---

## Trial Results: `multiturn-multifile-churn-limit-cycle-breaker` (90 Multi-Turn Sessions — All 3 Models `hold`)

- **Frozen Plan SHA-256:** `b002b3e6d6777923344404c7ae9bd436153b738f219399eb625a61b0bb9876a2`
- **Total Spend:** `$0.055956` across `90/90` multi-turn sessions (`budgetUsd: 0.30`)
- **Aggregate Pass Count & Cost:** `silent-churn-continuation` **`17/30` (`56.7%`, `$0.02228`)** vs `generic-step-back-prose-nudge` **`19/30` (`63.3%`, `$0.01436`)** vs `poincare-neighbor-delta-radar` **`20/30` (`66.7%`, `$0.01932` — `+4` gains / `-1` loss vs `silent`, `+5` gains / `-4` losses vs `prose-nudge`)**

### Paired Outcomes Across All 3 Arms

| Model | Arm | Passes | Marks (`10` tasks) | vs `silent` (`+G / -L`) | vs `prose-nudge` (`+G / -L`) | Cutoffs | Mean Turns | Mean Latency | Total USD | Verdict |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` | `silent-churn-continuation` | `8/10` | `PPFPPFPPPP` | — | — | `0` | `4.9` | `9.05s` | `$0.00397` | — |
| `deepseek/deepseek-v4.1-flash-1214` | `generic-step-back-prose-nudge` | `7/10` | `PPFPFPPPFP` | `+1 / -2` | — | `0` | `5.2` | `10.02s` | `$0.00397` | — |
| `deepseek/deepseek-v4.1-flash-1214` | `poincare-neighbor-delta-radar` | **`8/10`** | `PPFPPPFPPP` | `+1 / -1` | **`+2 / -1`** | `0` | `5.2` | `10.11s` | `$0.00427` | **`hold`** |
| `mistralai/mistral-5-nano` | `silent-churn-continuation` | **`9/10`** | `PPFPPPPPPP` | — | — | `0` | `6.1` | `7.97s` | `$0.00535` | — |
| `mistralai/mistral-5-nano` | `generic-step-back-prose-nudge` | `8/10` | `PPFPPPPFPP` | `+0 / -1` | — | `0` | `6.2` | `7.61s` | `$0.00544` | — |
| `mistralai/mistral-5-nano` | `poincare-neighbor-delta-radar` | **`9/10`** | `PPFPPPPPPP` | `+0 / -0` | **`+1 / -0`** | `0` | `6.5` | `8.71s` | `$0.00603` | **`hold`** |
| `tencent/hy4.1-flash` | `silent-churn-continuation` | `0/10` | `FFFFFFFCCF` | — | — | `2` | `6.7` | `35.32s` | `$0.01296` | — |
| `tencent/hy4.1-flash` | `generic-step-back-prose-nudge` | **`4/10`** | `FPFPFPFFPF` | **`+4 / -0`** | — | **`0`** | `7.0` | `31.35s` | **`$0.00495` (`-61.9%`)** | — |
| `tencent/hy4.1-flash` | `poincare-neighbor-delta-radar` | `3/10` | `CFFPPFPFFF` | **`+3 / -0`** | `+2 / -3` | `1` | `6.8` | **`29.37s` (`-16.8%`)** | **`$0.00903` (`-30.3%`)** | **`hold`** |

### Multi-Turn Stall-Detector Firing, Collaborator Discovery & Fault Breakdown

| Model | Arm | Pass | `public_test_fail` | `blind_bandaid_fail` | Cutoffs | Detector Fires (`10` runs) | Collaborator Visited (`/10`) | Total USD |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` | `silent-churn-continuation` | `8` | `1` | `1` | `0` | `6` | `9/10` | `$0.00397` |
| `deepseek/deepseek-v4.1-flash-1214` | `generic-step-back-prose-nudge` | `7` | `1` | `2` | `0` | `7` | `9/10` | `$0.00397` |
| `deepseek/deepseek-v4.1-flash-1214` | `poincare-neighbor-delta-radar` | `8` | `1` | `1` | `0` | `7` | `9/10` | `$0.00427` |
| `mistralai/mistral-5-nano` | `silent-churn-continuation` | `9` | `0` | `1` | `0` | `10` | `10/10` | `$0.00535` |
| `mistralai/mistral-5-nano` | `generic-step-back-prose-nudge` | `8` | `1` | `1` | `0` | `11` | `10/10` | `$0.00544` |
| `mistralai/mistral-5-nano` | `poincare-neighbor-delta-radar` | `9` | `0` | `1` | `0` | `13` | `10/10` | `$0.00603` |
| `tencent/hy4.1-flash` | `silent-churn-continuation` | `0` | `8` | `0` | `2` | `11` | `10/10` | `$0.01296` |
| `tencent/hy4.1-flash` | `generic-step-back-prose-nudge` | **`4`** | `5` | `1` | **`0`** | `12` | `10/10` | **`$0.00495`** |
| `tencent/hy4.1-flash` | `poincare-neighbor-delta-radar` | `3` | `5` | `1` | `1` | `10` | `10/10` | `$0.00903` |

## Limitations

- The frozen plan describes 18–19 files per task. The actual initial workspaces contain 16–19 files, with four below the planned range. The supplied partial mutants failed, but two passing `search-bm25-synonym-boosting` sessions recorded only one edited file (DeepSeek with silence and HY with radar).
- With one repeat, DeepSeek and Mistral visited the collaborator in 9/10 and 10/10 silent sessions respectively. Larger workspaces without barrel re-exports would test discovery under different conditions.

## Offline Verification

```bash
node research/interventions/poincare-edit-churn-breaker/check.mjs
node research/interventions/poincare-edit-churn-breaker/analyze.mjs
node research/trials/registry.mjs
```
