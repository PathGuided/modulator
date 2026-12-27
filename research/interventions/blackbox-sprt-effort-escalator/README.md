# Black-Box Wald SPRT Diagnostic-Surprise Effort Escalator

## 1. What failure did you observe, and where is the evidence?

The build harness resolves a single effort setting for the session. In `src/config/family-policy.mjs`, the default build policies set a minimum of high for Hy, a minimum of low for DeepSeek and a maximum of low for Mistral. The study varies effort outside these bounds.
1. **Static low.** The frozen plan names this arm `shipped-static-build-effort`. It applies low to every model. On Hy it passed 5 of 8 tasks, missing CDN, ridehail and warehouse.
2. **Static elevated effort.** Hy at high also passed 5 of 8. It gained CDN and warehouse but lost BGP and insurance compared with low. DeepSeek at medium passed the same 7 tasks as low while spending 18.1% more and taking 19.6% longer on average.

## 2. Which concept might explain the failure?

- **Abraham Wald (1945), ["Sequential Tests of Statistical Hypotheses"](https://doi.org/10.1214/aoms/1177731118), *Annals of Mathematical Statistics* 16(2):117–186** — Under a Sequential Probability Ratio Test (SPRT), an observer maintains a nominal low-cost operating hypothesis $H_0$ (routine 1-file localization) until cumulative diagnostic surprise exceeds an upper threshold (failing test run, edit/tool error, multi-file dirty change set, or $\ge 3$ distinct source files read without a green fix), rejecting $H_0$ in favor of $H_1$ (coupled cross-module interaction requiring deep reasoning).
- **Karl Johan Åström & Björn Wittenmark (1995), *Adaptive Control* (2nd ed., Addison-Wesley, Ch. 9: Gain Scheduling)** — Operating-point gain scheduling switches controller effort deterministically across observable regime boundaries (recon floor $\to$ nominal low triage $\to$ surprise-triggered high synthesis $\to$ post-green verification cooldown floor) with zero plant-identification LLM calls.
- *Analogy vs. evidence:* Wald SPRT and gain scheduling motivate gating elevated reasoning strictly on observable host surprise events; empirical evidence comes from 72 paired multi-turn sessions across eight CommonJS repositories with 13–15 files below.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **What changes (`escalator.mjs` wrapping `send()` in `src/harness/session.mjs` lines 444–456):** Before each turn's OpenRouter request, only the per-turn `reasoning.effort` parameter changes:
  - `shipped-static-build-effort` (`primary[0]`) uses static `low` on every turn across all three models.
  - `static-elevated-all-turns` uses `high` on Hy and `medium` on DeepSeek and Mistral. This arm matches the Hy minimum and exceeds the Mistral ceiling.
  - `wald-surprise-effort-escalator` (`primary[1]`): `$0-LLM` 3-gear controller (`createWaldSurpriseEscalator` in `escalator.mjs`):
    1. `RECON_FLOOR` (`none` on `HY4.1`/`DeepSeek`; `minimal` on `Mistral`): Turn 1 before any `src/` module has been read (`distinctSourceReads === 0 && !hasEdited`).
    2. `NOMINAL_TRIAGE_LOW` (`low` on all 3 models): initial `1–2` `src/` file reads with zero errors and `< 2` dirty files.
    3. `WALD_SURPRISE_ESCALATED` (`high` on `HY4.1`; `medium` on `DeepSeek` and `Mistral`): triggered immediately whenever `lastTurnHadError`, `lastTestExitCode !== 0`, `dirtyEditedFiles >= 2`, or `distinctSourceReads >= 3` without a verified green fix.
    4. `VERIFIED_COOLDOWN_FLOOR` (`none` / `minimal`): once `hasEdited && lastTestExitCode === 0 && !dirtySinceGreen && !lastTurnHadError`, decays back to floor effort for final confirmation/`finish`.
- **Fixed conditions.** Each arm uses the same prompts, files, hidden audits and seven tools (`list_files`, `read_file`, `grep_files`, `git_diff`, `edit_file`, `run_tests`, `finish`). Each session allows eight turns with temperature 0.2 and a limit of 16,384 tokens per turn.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** `wald-surprise-effort-escalator` improves multi-hop repair accuracy over `shipped-static-build-effort` on models with a positive effort curve (`HY4.1 Flash`) while cutting reasoning tokens and USD/pass below both static `low` churn and `static-elevated-all-turns`.
- **Nearby harm / reversal regime:**
  1. **Weak local tests.** A quick local pass after a single edit can lower effort before the builder checks a hidden invariant. This is a possible failure mode. All three adaptive warehouse runs actually escalated.
  2. **Models Where `low` Already Saturates Interactive Multi-Turn Synthesis (`DeepSeek V4.1` & `Mistral 5 Nano`):** On endpoints whose `low` effort mode already solves 3-hop invariants once `run_tests` prints concrete assertion diffs (`7/8 = 87.5%`), escalating to `medium` adds `+$0.00020`/pass (`+15.5%`) on `DeepSeek V4.1` without unlocking additional passes.

---

## Mandatory Modulator `src/` Transfer Gates

1. **Exact Modulator Integration Point:**
   - `src/config/family-policy.mjs` (`DEFAULT_WORKLOAD_THINKING_POLICIES`, lines 58–101; `resolveWorkloadThinking`, lines 154–239): expose optional 3-gear `build` bounds `{ floor, nominal, escalated }` for families benefiting from dynamic surprise escalation (`Hy`: `{ floor: 'none', nominal: 'low', escalated: 'high' }`, replacing unconditional Turn-1 `hy-build-min-high` at line 84 while keeping `DeepSeek` at static `low` `#488` and `Mistral` capped at `low` `#499`).
   - `src/harness/session.mjs` (`runCalls`, lines 288–321; `send`, lines 444–456): update `escalator.recordTurnEvents(...)` inside `runCalls` after each tool batch and pass `thinking: escalator.nextTurnDecision().effort` into `request(...)` inside `send()` when no explicit CLI/env thinking override (`PI_MODULATOR_BUILD_THINKING`) is set.
2. **100% Repo-Agnostic Observable Trigger:**
   - Uses exclusively host tool-loop state: distinct non-test file reads, dirty edited file count since last green test run, latest test command exit code, and last-turn tool/patch error flag. Zero task keywords, file-extension assumptions, or extra LLM calls.
3. **Multi-File / Multi-Turn Realism:**
   - The frozen plan and prompts describe 13 files. Counting `package.json`, `README.md`, the incident test and 10–12 source modules gives one repository with 13 files, six with 14 and one with 15. The same discrepancy applies across arms.
4. **3-Mutant Grader Audit (`check.mjs`):**
   - `check.mjs` runs each incident test and hidden audit directly against the unpatched files. Both fail on all eight tasks. All eight reference patches pass, and the grader rejects all 24 mutants.

---

## Trial Results: `trials/blackbox-multifile-surprise-effort-escalation/`

- **Design:** Prospective paired 3-arm multi-turn build study (`8` repositories with 13–15 files $\times$ `3` arms $\times$ `3` pinned OpenRouter endpoints = `72` multi-turn sessions; `planHash = 805b9a2222fe724daccb431487e8b3acce9e0bc3c45af9f9873c6a1871a8b4b0`).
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

1. **Hy passed 6 of 8 with adaptive effort and 5 of 8 with each static setting.**
   - Against static low, adaptive effort gained CDN and ridehail and lost insurance. Against static high, it gained ridehail and BGP and lost warehouse. Only the adaptive arm solved ridehail. Both adaptive and static high solved CDN.
   - Adaptive effort cost $0.00115 per pass, compared with $0.00162 at low and $0.00146 at high. The net gain of one against low falls short of the two required to advance.
2. **DeepSeek and Mistral passed the same 7 of 8 tasks in all three arms.**
   - Both missed the warehouse audit in every arm. The audit checks that an order fails when SOLV stock has expired and that a later ACID order still succeeds. Each adaptive run recorded 11 source reads and three edits. Hy escalated for five turns, DeepSeek for three and Mistral for two. The recorded failure category does not identify which assertion failed.

## Limitations & Next Steps

- All three decisions are `hold`. Replicate the Hy comparison against static high on at least 16 fresh tasks before changing its build policy.

## Offline Reproduction & Verification

```bash
node research/interventions/blackbox-sprt-effort-escalator/check.mjs
node research/interventions/blackbox-sprt-effort-escalator/analyze.mjs
node research/trials/registry.mjs
```
