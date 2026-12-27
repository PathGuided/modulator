# Second-Look Interface Cone & Null-Hypothesis Abstention

## 1. What failure did you observe, and where is the evidence?

In `src/harness/second-look.mjs` (`buildSecondLookPrompt`, lines 40–73; `parseSecondLookPicks`, lines 97–113) and `src/harness/session.mjs` (`finish`, lines 326–356), `modulator-harness build --second-look` makes one tool-less cross-model request right after local checks pass, suffering from two structural defects:
1. **Cross-File Caller/Callee Blindness (`<change>` Diff-Only Tunnel Vision):** `buildSecondLookPrompt` (lines 54, 67) shows the tool-less reviewer only `task` and `<change>${diff}</change>` (`git diff HEAD`). When a multi-file patch passes local unit tests while subtly breaking an untouched sibling caller or consumer in another module—for example changing a return value from scalar cents to `{ usdCents, spot }`, milliseconds vs. seconds, `bps` vs. `kbps`, `Set` vs. `Array`, signed `h | 0` vs. unsigned `h >>> 0`, or `{ fresh: false }` vs. `false`—the untouched caller never appears in `git diff`. Under `stock-diff-only-second-look`, `deepseek/deepseek-v4.1-flash-1214` rescued only **`2/8` (`25.0%`)** cross-file defects (`4/10` overall) and `tencent/hy4.1-flash` rescued **`5/8` (`62.5%`)** (`7/10` overall).
2. **Mandatory False-Alarm Builder Reopens (`100%` Clean-Build Churn):** Line 49 instructs the reviewer to *"Choose the 3 sections of the specification whose rules this change most likely still breaks"* (and line 112 `return valid.length ? valid : null` treats `[]` as `'failed'`). On already-clean multi-file diffs (`clean-s3-multipart-etag-verifier`, `clean-cron-dst-window-scheduler`), `stock-diff-only-second-look` manufactured false-alarm section picks on **`6/6` (`100%`)** clean runs across all three models, burning **`29` wasted multi-turn builder reopen turns** and inflating cost per pass by `1.3x–2.9x`.

## 2. Which concept might explain the failure?

- **Mark Weiser (1981), ["Program Slicing"](https://doi.org/10.1109/TSE.1984.5010248), *ICSE / IEEE Transactions on Software Engineering* SE-10(4):352–357** — Interface contract bugs reside on the 1-hop def-use boundary between modified exports and their untouched call sites. Augmenting a local diff with a deterministic 1-hop caller/callee boundary cone restores cross-module observability without giving the second-look reviewer multi-turn file-reading tools.
- **Jerzy Neyman & Egon S. Pearson (1933), ["On the Problem of the Most Efficient Tests of Statistical Hypotheses"](https://doi.org/10.1098/rsta.1933.0009), *Philosophical Transactions of the Royal Society A* 231:289–337** — Forcing a detector to reject the null hypothesis (`>= 1` mandatory defect pick) sets false-positive rate $\alpha = 1.0$ under $H_0$ (clean build). Permitting explicit null-hypothesis abstention (`{"sections":[]}`) gated on concrete `<change>` / `<interface_cone>` evidence bounds $\alpha$ near `0` while concentrating builder follow-up turns on genuine contradictions.
- *Analogy vs. evidence:* Program slicing and Neyman-Pearson hypothesis testing motivate the 1-hop `<interface_cone>` + `[]` abstention design; paired empirical evidence comes from 90 cross-family tool-less second-look + multi-turn builder follow-up pipelines across 10 11-file repositories below.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **What changes (`cone.mjs` wrapping `src/harness/second-look.mjs`):** At the `finish()` second-look boundary (`src/harness/session.mjs` lines 326–356), after local unit tests exit `0`:
  - `stock-diff-only-second-look` (`primary[0]`): calls exact `buildSecondLookPrompt({ task, diff })` and `parseSecondLookPicks` from `src/harness/second-look.mjs` (diff-only `<change>`, mandatory 3 section picks).
  - `diff-only-with-abstention` (active control): diff-only `<change>` (no `<interface_cone>`), upgraded solely to allow `0 to 3` picks (`{"sections":[]}`).
  - `interface-cone-abstaining-second-look` (`primary[1]`): runs `$0-LLM` deterministic `extractInterfaceCone(baseFiles, liveFiles, { maxLines: 55 })` in Node.js (`< 1ms`), appending `<interface_cone>` (untouched workspace call sites invoking modified exports + declaration/return headers of untouched imported helpers) after `<change>`, and permits `{"sections":[]}` abstention (which skips `reopen(message)` in `session.mjs`, costing `0` extra builder turns).
- **What stays fixed:** Identical 11-file CommonJS workspaces, identical pre-second-look diffs (all passing `test/unit.test.js`), identical orthogonal cross-family second-look partner assignment (`HY4.1 <- DeepSeek`, `DeepSeek <- Mistral`, `Mistral <- HY4.1`, all at `effort: 'low'`, `maxTokens: 16384`), identical `formatSecondLookMessage` delivery (`src/harness/second-look.mjs` line 116), and identical `<= 5`-turn builder follow-up loop (`effort: 'none'` on `HY4.1`/`DeepSeek`, `'minimal'` on `Mistral`). Both the partner call and all builder follow-up turns are billed to the cell's USD and `elapsedMs`.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** `interface-cone-abstaining-second-look` rescues cross-file caller/contract mismatches invisible to both diff-only arms while eliminating `100%` of clean-build false-alarm builder reopens, lowering total pipeline USD cost per pass.
- **Nearby harm / reversal regime:**
  1. **Dynamic / Reflective Dispatch:** String-concatenated event names, dependency-injection containers, or framework decorators without lexical identifier references to modified exports will not appear in a 1-hop token caller scan, causing an abstaining reviewer to treat `<interface_cone>` as complete when an indirect consumer exists.
  2. **Unescaped Markdown Backtick Quotes in Tool-Less JSON Replies (Observed on Cell 76):** When a partner model (`tencent/hy4.1-flash` at `effort: 'low'`) copies a spec clause containing inner double quotes inside backticks (`` `tenantId + ":" + aggregateId` ``) into `"rule":"..."` without JSON-escaping `"`, `firstJsonObject` (`src/harness/second-look.mjs` line 87) throws `SyntaxError` and drops a valid finding (`10/10 -> 9/10` on `Mistral <- HY4.1`). Enforcing `response_format: { type: 'json_schema' }` on `secondLook.complete` eliminates this parser failure cleanly.

---

## Mandatory Modulator `src/` Transfer Gates

1. **Exact Modulator Integration Point:**
   - `src/harness/second-look.mjs`:
     - `changeSnapshot(cwd)` (lines 136–159) + `buildSecondLookPrompt({ task, diff, interfaceCone })` (lines 40–73): append `$0-LLM` `<interface_cone>` (`<= 55` lines) scanned from untouched tracked files in `cwd`, and change `"Choose the 3 sections..."` / `"Choose the 1 to 3 requirements..."` to `"Choose 0 to 3..."` with `{"sections":[]}` / `{"requirements":[]}` abstention.
     - `parseSecondLookPicks(message, mode)` (lines 97–113) & `runSecondLook` (lines 222–226): distinguish clean empty array `[]` (`done('clean', { picks: [] })` with `message: undefined`) from parse errors (`null`), and pass strict JSON schema decoding where supported.
   - `src/harness/session.mjs`: `finish()` (lines 349–354) already skips `reopen(message)` whenever `!message`—suppressing the `onWarning` log when `record.status === 'clean'` completes the integration with zero extra loop changes.
2. **100% Repo-Agnostic Observable Trigger:**
   - Fires strictly at Modulator's existing post-check `finish()` boundary (`src/harness/session.mjs` line 334) using only `git diff HEAD` changed paths, exported identifier tokens, and workspace relative imports.
3. **Multi-File / Multi-Turn Realism:**
   - Evaluated across **10 disjoint 11-file CommonJS service repositories** (`9` `src/` modules + `package.json` + `test/unit.test.js`: `8` subtle cross-file caller/contract defects passing local unit tests + `2` already-clean multi-file diffs) in a live cross-family tool-less second-look $\to$ `<= 5`-turn builder tool-calling pipeline (`90` pipelines total).
4. **3-Mutant Grader Audit (`check.mjs`):**
   - `check.mjs` deterministically verifies offline that all `10` pre-second-look diffs pass `test/unit.test.js`, all `8` cross-file defect diffs fail `hiddenIntegrationTest` before second-look, all `10` clean multi-file `referencePatch` solutions pass `100%`, and **`30/30` distinct buggy multi-file `mutantPatches`** (`3` per task) fail `0%`.

---

## Trial Results: `trials/multifile-toolless-second-look-caller-slice-and-abstention/`

- **Design:** Prospective paired 3-arm cross-model second-look + multi-turn builder study (`10` 11-file repositories $\times$ `3` arms $\times$ `3` pinned OpenRouter endpoints = `90` pipelines; `planHash = b2e1688bdf5935880d0e223d22764b903ea5b59adbc773282fbfe0409140773b`).
- **Total Spend:** **`$0.08403`** across all 90 pipelines (`budgetUsd = $0.30`, `0` cutoffs).

### Paired Per-Model Cross-Family Second-Look Scorecard

| Builder Model (`<-` Second-Look Partner) | Arm | Overall Pass | Cross-File Defects (`8`) | Clean Builds (`2`) & False Alarms | Wasted Clean Turns | Total USD | Cost / Pass | Mean Latency | Verdict |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` (`<- DeepSeek V4.1`) | `stock-diff-only-second-look` | `7/10` | `5/8` | `2/2` (**`2/2` false alarms**) | `10` | `$0.011648` | `$0.00166` | `44.79s` | — |
| `tencent/hy4.1-flash` (`<- DeepSeek V4.1`) | `diff-only-with-abstention` | `9/10` | `7/8` | `2/2` (`0/2` false alarms) | `0` | `$0.006876` | `$0.00076` | `26.88s` | — |
| `tencent/hy4.1-flash` (`<- DeepSeek V4.1`) | **`interface-cone-abstaining-second-look`** | **`9/10` (`+2/-0`)** | **`7/8`** | **`2/2` (`0/2` false alarms)** | **`0`** | **`$0.005201`** | **`$0.00058` (`0.35x`!)** | **`18.22s` (`-59.3%`!)** | **`advance`** |
| `deepseek/deepseek-v4.1-flash-1214` (`<- Mistral 5 Nano`) | `stock-diff-only-second-look` | `4/10` | `2/8` | `2/2` (**`2/2` false alarms**) | `10` | `$0.006567` | `$0.00164` | `14.89s` | — |
| `deepseek/deepseek-v4.1-flash-1214` (`<- Mistral 5 Nano`) | `diff-only-with-abstention` | `5/10` | `3/8` | `2/2` (`1/2` false alarms) | `5` | `$0.003824` | `$0.00076` | `8.96s` | — |
| `deepseek/deepseek-v4.1-flash-1214` (`<- Mistral 5 Nano`) | **`interface-cone-abstaining-second-look`** | **`6/10` (`+3/-1`)** | **`4/8` (`2.0x` stock)** | **`2/2` (`0/2` false alarms)** | **`0`** | **`$0.004292`** | **`$0.00072` (`0.44x`!)** | **`8.35s` (`-43.9%`!)** | **`advance`** |
| `mistralai/mistral-5-nano` (`<- HY4.1 Flash`) | `stock-diff-only-second-look` | `10/10` | `8/8` | `2/2` (**`2/2` false alarms**) | `9` | `$0.018405` | `$0.00184` | `61.77s` | — |
| `mistralai/mistral-5-nano` (`<- HY4.1 Flash`) | `diff-only-with-abstention` | `10/10` | `8/8` | `2/2` (`1/2` false alarms) | `5` | `$0.013976` | `$0.00140` | `45.60s` | — |
| `mistralai/mistral-5-nano` (`<- HY4.1 Flash`) | **`interface-cone-abstaining-second-look`** | **`9/10` (`+0/-1`)** | **`7/8`** | **`2/2` (`0/2` false alarms)** | **`0`** | **`$0.013246`** | **`$0.00147` (`0.80x`)** | **`41.15s` (`-33.4%`)** | **`retire`** |
| **Pooled Cohort (`30` pipelines / arm)** | `stock-diff-only-second-look` | `21/30` (`70.0%`) | `15/24` (`62.5%`) | `6/6` (**`6/6 = 100%` FA**) | `29` | `$0.036620` | `$0.00174` | `40.48s` | — |
| **Pooled Cohort (`30` pipelines / arm)** | `diff-only-with-abstention` | `24/30` (`80.0%`) | `18/24` (`75.0%`) | `6/6` (`2/6 = 33.3%` FA) | `10` | `$0.024676` | `$0.00103` | `27.15s` | — |
| **Pooled Cohort (`30` pipelines / arm)** | **`interface-cone-abstaining-second-look`** | **`24/30` (`80.0%`)** | **`18/24` (`75.0%`)** | **`6/6` (`0/6 = 0.0%` FA!)** | **`0`** | **`$0.022739`** | **`$0.00095` (`-45.4%`)** | **`22.57s` (`-44.2%`)** | **`2 advance, 1 retire`** |

### Key Scientific & Runtime Insights

1. **Double `ADVANCE` on `HY4.1 Flash` (`7/10 -> 9/10`, `-65.1%` Cost/Pass, `-59.3%` Time) and `DeepSeek V4.1` (`4/10 -> 6/10`, `-56.1%` Cost/Pass, `-43.9%` Time):**
   - On `deepseek/deepseek-v4.1-flash-1214` (`<- Mistral 5 Nano`), `interface-cone-abstaining-second-look` **doubled** cross-file defect rescue (`2/8 -> 4/8`), strictly outperforming **both** `stock-diff-only-second-look` (`4/10`) and `diff-only-with-abstention` (`5/10`) while cutting cost/pass from `$0.00164` to `$0.00072` (`0.44x`).
   - On `tencent/hy4.1-flash` (`<- DeepSeek V4.1`), `interface-cone-abstaining-second-look` lifted accuracy from `7/10` to `9/10` (`+2 / -0`) and outperformed `diff-only-with-abstention` on both total spend (`$0.005201` vs `$0.006876`, **`-24.4%`**) and latency (`18.22s` vs `26.88s`, **`-32.2%`**) because `<interface_cone>` pinpointed the exact cross-file caller contradiction in `1.40` focused picks rather than broad speculative sweeps.
2. **`100% -> 0%` Elimination of Clean-Build False-Alarm Reopens (`29 -> 0` Wasted Builder Turns):**
   - `stock-diff-only-second-look` reopened `6/6` (`100%`) already-clean builds (`29` wasted turns). `diff-only-with-abstention` still suffered `2/6` (`33.3%`) false alarms (`10` wasted turns) because without seeing untouched callers in `<interface_cone>`, reviewers suspected caller incompatibilities on clean diffs. Adding `<interface_cone>` reduced clean-build false alarms to **`0/6` (`0.0%`, `0` wasted turns)** across all three models.
3. **Production Parser Finding on `Mistral <- HY4.1` (`src/harness/second-look.mjs:87`):**
   - The single loss on `mistralai/mistral-5-nano` (`kafka-outbox-partition-router`, `10/10 -> 9/10`) was NOT a slice hallucination: `HY4.1 Flash` identified the exact `h | 0` vs `hashRoutingKey(key) % partitionCount` negative-index bug across `fnv32.js`, `partitioner.js`, and `dispatcher.js`, but copied verbatim `` `tenantId + ":" + aggregateId` `` with unescaped `"` inside `"rule":"..."`, causing `firstJsonObject` (`src/harness/second-look.mjs` line 87) to throw `SyntaxError`. Pairing `<interface_cone>` with `strict: true` `json_schema` output (or preferring `DeepSeek`/`Mistral` as second-look partners) prevents this failure completely.

## Limitations & Next Steps

- **Lexical 1-Hop Scope:** Covers direct CommonJS/ESM relative imports and exported symbol references (`<= 55` lines). Indirect 2-hop adapters or dynamic event-bus consumers require optional 2-hop type/export graph indexing.

## Offline Reproduction & Verification

```bash
node research/interventions/second-look-interface-cone/check.mjs
node research/interventions/second-look-interface-cone/analyze.mjs
node research/trials/registry.mjs
```
