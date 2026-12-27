# Black-Box Wald SPRT Diagnostic-Surprise Effort Escalator

## 1. What failure did you observe, and where is the evidence?

In `src/config/family-policy.mjs` (`DEFAULT_WORKLOAD_THINKING_POLICIES`, lines 58–101; `resolveWorkloadThinking`, lines 154–239) and `src/harness/session.mjs` (`runCalls`, lines 288–321; `send`, lines 444–456; main turn loop, lines 513–559), `modulator-harness build` resolves a **single static thinking level for the entire multi-turn build session**:
1. **Static-Low Synthesis Under-Allocation on Zero-Spoiler Multi-File Tickets:** In our prior `phase-adaptive-reasoning-controller` study (`PR #508`), repository `README.md` files summarized domain rules, allowing static floor/low effort to reach near-ceiling (`8/8` on `HY4.1` and `DeepSeek`). When all formula spoilers are stripped from `README.md`, task prompts, and code comments—leaving **13-file zero-spoiler customer incident escalations** whose bugs span 3-hop module chains (`src/` entry $\to$ intermediate coordinator $\to$ leaf policy/ledger module)—uniform `low` effort (`shipped-static-build-effort`) on `tencent/hy4.1-flash` drops from `100%` to **`5/8` (`62.5%`, `$0.00162`/pass, `3,742` mean CoT tokens)**, failing `cdn-origin-shield-stale-if-error`, `ridehail-surge-pool-detour-matcher`, and `warehouse-hazmat-aisle-wave-picker`.
2. **Static-High Discovery Over-Thinking (`hy-build-min-high`, line 84):** Conversely, clamping every turn of `tencent/hy4.1-flash` to `high` (`static-elevated-all-turns`, matching `hy-build-min-high` in `family-policy.mjs:84–91`) burns heavy CoT on Turn-1 directory listing and Turn-2 initial file triage—stalling **`5/8` (`62.5%`, `$0.00146`/pass, `3,440` mean CoT tokens)** by rescuing `cdn-origin-shield-stale-if-error` and `warehouse-hazmat-aisle-wave-picker` while regressing on `bgp-route-flap-damping-selector` and `insurance-deductible-oop-coordination`. On `deepseek/deepseek-v4.1-flash-1214`, static `medium` on all turns (`7/8`) inflates spend by **`+18.1%`** (`$0.00129` $\to$ `$0.00152`/pass) and latency by **`+19.6%`** (`24.13s` $\to$ `28.86s`) over static `low` (`7/8`) with zero accuracy gain.

## 2. Which concept might explain the failure?

- **Abraham Wald (1945), ["Sequential Tests of Statistical Hypotheses"](https://doi.org/10.1214/aoms/1177731118), *Annals of Mathematical Statistics* 16(2):117–186** — Under a Sequential Probability Ratio Test (SPRT), an observer maintains a nominal low-cost operating hypothesis $H_0$ (routine 1-file localization) until cumulative diagnostic surprise exceeds an upper threshold (failing test run, edit/tool error, multi-file dirty change set, or $\ge 3$ distinct source files read without a green fix), rejecting $H_0$ in favor of $H_1$ (coupled cross-module interaction requiring deep reasoning).
- **Karl Johan Åström & Björn Wittenmark (1995), *Adaptive Control* (2nd ed., Addison-Wesley, Ch. 9: Gain Scheduling)** — Operating-point gain scheduling switches controller effort deterministically across observable regime boundaries (recon floor $\to$ nominal low triage $\to$ surprise-triggered high synthesis $\to$ post-green verification cooldown floor) with zero plant-identification LLM calls.
- *Analogy vs. evidence:* Wald SPRT and gain scheduling motivate gating elevated reasoning strictly on observable host surprise events; empirical evidence comes from 72 paired multi-turn sessions across 8 13-file zero-spoiler CommonJS repositories below.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **What changes (`escalator.mjs` wrapping `send()` in `src/harness/session.mjs` lines 444–456):** Before each turn's OpenRouter request, only the per-turn `reasoning.effort` parameter changes:
  - `shipped-static-build-effort` (`primary[0]`): static `low` on every turn across all 3 models.
  - `static-elevated-all-turns` (active high-spend control): static elevated effort on every turn (`high` on `tencent/hy4.1-flash`; `medium` on `deepseek/deepseek-v4.1-flash-1214` and `mistralai/mistral-5-nano`, respecting `#499` against `high` on Mistral).
  - `wald-surprise-effort-escalator` (`primary[1]`): `$0-LLM` 3-gear controller (`createWaldSurpriseEscalator` in `escalator.mjs`):
    1. `RECON_FLOOR` (`none` on `HY4.1`/`DeepSeek`; `minimal` on `Mistral`): Turn 1 before any `src/` module has been read (`distinctSourceReads === 0 && !hasEdited`).
    2. `NOMINAL_TRIAGE_LOW` (`low` on all 3 models): initial `1–2` `src/` file reads with zero errors and `< 2` dirty files.
    3. `WALD_SURPRISE_ESCALATED` (`high` on `HY4.1`; `medium` on `DeepSeek` and `Mistral`): triggered immediately whenever `lastTurnHadError`, `lastTestExitCode !== 0`, `dirtyEditedFiles >= 2`, or `distinctSourceReads >= 3` without a verified green fix.
    4. `VERIFIED_COOLDOWN_FLOOR` (`none` / `minimal`): once `hasEdited && lastTestExitCode === 0 && !dirtySinceGreen && !lastTurnHadError`, decays back to floor effort for final confirmation/`finish`.
- **What stays fixed:** Identical system prompt, identical zero-spoiler customer escalation prompts, identical 13-file CommonJS workspaces (`11` `src/` modules + `README.md` + `test/incident.test.js`), identical 6 tools (`list_files`, `read_file`, `grep_files`, `edit_file`, `run_tests`, `finish`), identical `maxTurns = 8`, `temperature = 0.2`, `maxTokens = 16384`, and identical hidden behavioral integration audits.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** `wald-surprise-effort-escalator` improves multi-hop repair accuracy over `shipped-static-build-effort` on models with a positive effort curve (`HY4.1 Flash`) while cutting reasoning tokens and USD/pass below both static `low` churn and `static-elevated-all-turns`.
- **Nearby harm / reversal regime:**
  1. **Silent Spec-Gap Bugs Passing Weak Local Tests:** When the local test suite (`run_tests`) already passes after a 1-file edit inside `< 3` source reads—for example `warehouse-hazmat-aisle-wave-picker`, where the local incident test did not exercise mid-wave rollback across two lines sharing a SKU—no diagnostic surprise fires before `VERIFIED_COOLDOWN_FLOOR`, so an unverified edge invariant is not re-audited at elevated effort.
  2. **Models Where `low` Already Saturates Interactive Multi-Turn Synthesis (`DeepSeek V4.1` & `Mistral 5 Nano`):** On endpoints whose `low` effort mode already solves 3-hop invariants once `run_tests` prints concrete assertion diffs (`7/8 = 87.5%`), escalating to `medium` adds `+$0.00020`/pass (`+15.5%`) on `DeepSeek V4.1` without unlocking additional passes.

---

## Mandatory Modulator `src/` Transfer Gates

1. **Exact Modulator Integration Point:**
   - `src/config/family-policy.mjs` (`DEFAULT_WORKLOAD_THINKING_POLICIES`, lines 58–101; `resolveWorkloadThinking`, lines 154–239): expose optional 3-gear `build` bounds `{ floor, nominal, escalated }` for families benefiting from dynamic surprise escalation (`Hy`: `{ floor: 'none', nominal: 'low', escalated: 'high' }`, replacing unconditional Turn-1 `hy-build-min-high` at line 84 while keeping `DeepSeek` at static `low` `#488` and `Mistral` capped at `low` `#499`).
   - `src/harness/session.mjs` (`runCalls`, lines 288–321; `send`, lines 444–456): update `escalator.recordTurnEvents(...)` inside `runCalls` after each tool batch and pass `thinking: escalator.nextTurnDecision().effort` into `request(...)` inside `send()` when no explicit CLI/env thinking override (`PI_MODULATOR_BUILD_THINKING`) is set.
2. **100% Repo-Agnostic Observable Trigger:**
   - Uses exclusively host tool-loop state: distinct non-test file reads, dirty edited file count since last green test run, latest test command exit code, and last-turn tool/patch error flag. Zero task keywords, file-extension assumptions, or extra LLM calls.
3. **Multi-File / Multi-Turn Realism:**
   - Evaluated in live `<= 8`-turn tool-calling sessions across **8 disjoint 13-file CommonJS repositories** (`11` `src/` modules + minimal architecture-free `README.md` `< 420` chars + `test/incident.test.js` = `72` multi-turn sessions total) modeled as zero-spoiler customer production tickets.
4. **3-Mutant Grader Audit (`check.mjs`):**
   - `check.mjs` deterministically verifies offline that all `8` baseline workspaces fail `test/incident.test.js` + `hiddenAuditTest`, all `8` clean multi-file `referencePatch` solutions pass `100%`, and **`24/24` distinct buggy multi-file `mutantPatches`** (`3` per task, including local-test-only band-aids) fail `0%`.

---

## Trial Results: `trials/blackbox-multifile-surprise-effort-escalation/`

- **Design:** Prospective paired 3-arm multi-turn build study (`8` 13-file zero-spoiler repositories $\times$ `3` arms $\times$ `3` pinned OpenRouter endpoints = `72` multi-turn sessions; `planHash = 805b9a2222fe724daccb431487e8b3acce9e0bc3c45af9f9873c6a1871a8b4b0`).
- **Total Spend:** **`$0.07655`** across all 72 multi-turn sessions (`budgetUsd = $0.30`, `0` cutoffs).

### Paired Per-Model Multi-Turn Effort-Scheduling Scorecard

| Model | Arm | Pass (`8`) | Paired $\Delta$ vs `static-low` | Escalated / Total Turns | Mean CoT Tokens | Total USD | Cost / Pass | Mean Latency | Verdict |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` | `shipped-static-build-effort` (`low`) | `5/8` (`62.5%`) | — | `0.0 / 7.9` | `3,742` | `$0.008087` | `$0.00162` | `34.63s` | — |
| `tencent/hy4.1-flash` | `static-elevated-all-turns` (`high`) | `5/8` (`62.5%`) | `+2 / -2` (`0`) | `8.0 / 8.0` | `3,440` | `$0.007299` | `$0.00146` | `33.74s` | — |
| `tencent/hy4.1-flash` | **`wald-surprise-effort-escalator`** | **`6/8` (`75.0%`)** | **`+2 / -1` (`+1`)** | **`4.9 / 8.0`** | **`2,794` (`-18.8%` vs `high`)** | **`$0.006912`** | **`$0.00115` (`-29.0%`!)** | **`30.46s` (`-12.0%`)** | **`hold`** |
| `deepseek/deepseek-v4.1-flash-1214` | `shipped-static-build-effort` (`low`) | `7/8` (`87.5%`) | — | `0.0 / 7.5` | `1,464` | `$0.009030` | `$0.00129` | `24.13s` | — |
| `deepseek/deepseek-v4.1-flash-1214` | `static-elevated-all-turns` (`medium`) | `7/8` (`87.5%`) | `+0 / -0` (`0`) | `7.5 / 7.5` | `1,909` | `$0.010664` | `$0.00152` | `28.86s` | — |
| `deepseek/deepseek-v4.1-flash-1214` | **`wald-surprise-effort-escalator`** | **`7/8` (`87.5%`)** | **`+0 / -0` (`0`)** | **`4.6 / 7.4`** | **`1,382` (`-27.6%` vs `med`)** | **`$0.010417`** | **`$0.00149`** | **`23.50s` (`-18.6%` vs `med`)** | **`hold`** |
| `mistralai/mistral-5-nano` | `shipped-static-build-effort` (`low`) | `7/8` (`87.5%`) | — | `0.0 / 6.6` | `2,893` | `$0.008582` | `$0.00123` | `14.04s` | — |
| `mistralai/mistral-5-nano` | `static-elevated-all-turns` (`medium`) | `7/8` (`87.5%`) | `+0 / -0` (`0`) | `6.3 / 6.3` | `2,157` | `$0.007298` | `$0.00104` | `12.24s` | — |
| `mistralai/mistral-5-nano` | **`wald-surprise-effort-escalator`** | **`7/8` (`87.5%`)** | **`+0 / -0` (`0`)** | **`2.4 / 6.4`** | **`2,519`** | **`$0.008261`** | **`$0.00118` (`-4.1%`)** | **`13.29s` (`-5.3%`)** | **`hold`** |
| **Pooled Cohort (`24` sessions / arm)** | `shipped-static-build-effort` | `19/24` (`79.2%`) | — | `0.0 / 7.3` | `2,700` | `$0.025699` | `$0.00135` | `24.27s` | — |
| **Pooled Cohort (`24` sessions / arm)** | `static-elevated-all-turns` | `19/24` (`79.2%`) | `+2 / -2` (`0`) | `7.3 / 7.3` | `2,502` | `$0.025261` | `$0.00133` | `24.95s` | — |
| **Pooled Cohort (`24` sessions / arm)** | **`wald-surprise-effort-escalator`** | **`20/24` (`83.3%`)** | **`+2 / -1` (`+1`)** | **`4.0 / 7.3`** | **`2,232` (`-17.3%`)** | **`$0.025590`** | **`$0.00128` (`-5.2%`)** | **`22.42s` (`-7.6%`)** | **`3 hold`** |

### Key Scientific & Runtime Insights

1. **On `tencent/hy4.1-flash`, `wald-surprise-effort-escalator` Beat BOTH Static `low` (`5/8`) AND Static `high` (`5/8`) at `-29.0%` Lower Cost/Pass (`6/8`, `$0.00115`/pass):**
   - Zero-spoiler 13-file tickets broke the `AZ-1` ceiling on `HY4.1 Flash` (`5/8 = 62.5%` on static `low`). Crucially, Modulator's current static `high` policy (`static-elevated-all-turns`, `5/8`) gained `+2` (`cdn-origin-shield-stale-if-error`, `warehouse-hazmat-aisle-wave-picker`) but lost `-2` (`bgp-route-flap-damping-selector`, `insurance-deductible-oop-coordination`) by burning early turns in deep speculative CoT before reading downstream sibling modules.
   - Gating `high` strictly on diagnostic surprise (`4.9 / 8.0` escalated turns) lifted `HY4.1 Flash` to **`6/8` (`75.0%`)**—rescuing both `cdn-origin-shield-stale-if-error` and `ridehail-surge-pool-detour-matcher` (which *neither* static `low` nor static `high` solved!) while avoiding static `high`'s regression on `bgp-route-flap-damping-selector`, cutting CoT tokens by **`-25.3%`** vs static `low` (`-18.8%` vs static `high`), latency by **`-12.0%`**, and cost/pass by **`-29.0%`** (`$0.00162` $\to$ `$0.00115`; **`-21.2%`** cheaper than static `high` `$0.00146`). Under pre-registered `plan.criteria` (`minNetGains: 2`), `+2 / -1` (`+1` net gain on `N = 8`) is recorded honestly as **`hold`**, warranting larger `N >= 16` replication on `Hy` specifically.
2. **Direct Multi-Turn Validation of `deepseek-build-min-low` (`#488`) and `mistral-build-max-low` (`#499`):**
   - Unlike 1-shot tool-less review/synthesis where `effort=none` collapses, inside an interactive multi-turn `run_tests` loop `DeepSeek V4.1` and `Mistral 5 Nano` at static `low` already solved **`7/8` (`87.5%`)** zero-spoiler 13-file tickets, matching `static-elevated-all-turns` (`7/8`) and `wald-surprise-effort-escalator` (`7/8`). Every model's sole remaining failure on `DeepSeek` and `Mistral` (`warehouse-hazmat-aisle-wave-picker`) stemmed from an unexercised two-line shared-SKU rollback invariant rather than reasoning budget—precisely where **Study BD-1 (`second-look-interface-cone`)** operates.

## Limitations & Next Steps

- **Sample Size Power on `Hy` (`N = 8`):** Because `HY4.1 Flash` achieved `+2 / -1` (`6/8` vs `5/8` on both static `low` and static `high`) at `-21%` to `-29%` lower cost/pass, run a dedicated `Hy`-only `N = 16` replication on `20+`-file repositories before replacing static `hy-build-min-high` (`src/config/family-policy.mjs:84`) with `createWaldSurpriseEscalator`, while keeping `DeepSeek` and `Mistral` on their shipped static `low` build policies.

## Offline Reproduction & Verification

```bash
node research/interventions/blackbox-sprt-effort-escalator/check.mjs
node research/interventions/blackbox-sprt-effort-escalator/analyze.mjs
node research/trials/registry.mjs
```
