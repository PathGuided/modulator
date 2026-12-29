# Shadow-Verified Silence (`shadow-verified-silence`)

## Question

Instead of firing synchronous static guard warnings into `tool_result` mid-edit (which distract models on multi-step refactors and emit false alarms on sanitized code), can Modulator **buffer static guard suspicions silently during edits**, run background shadow affected tests + Node V8 diff-line coverage keyed by `diff_sha256`, **suppress all buffered warnings when shadow verification passes with 100% diff-line execution**, and hold **once at finish** with combined static + dynamic proof only when a shadow test fails or changed lines remain `0%`-executed?

## Mechanism (Pure Research Study)

Standalone prototype in [`prototype/shadow-silence.mjs`](./prototype/shadow-silence.mjs) (zero changes to `src/` or `test/`):

1. **Silent static suspicion buffer (`onEdit`):** Scans each edited source file for 4 realistic static guard classes (caller contract impact, producer/consumer seam topic mismatch, new `throw` statements, and dynamic SQL/path sink interpolation) and buffers them silently (`0B` mid-edit output) while triggering a debounced background `diff_sha256`-keyed shadow verification job.
2. **Background dynamic verification:** Runs affected unit/downstream tests inside a disposable copy with `NODE_V8_COVERAGE` active, producing exact pass/fail status and diff-line coverage while the agent keeps working.
3. **Finish-time dynamic suppression (`evaluateAtFinish`):**
   - If shadow affected tests **pass** and changed executable diff lines have **`100%` execution** (zero `0%`-executed lines), all buffered static suspicions are **suppressed silently** (`0` finish holds, `0B` context).
   - If a shadow test **fails** OR changed lines remain **`0%`-executed**, holds once via Pi's `agent_before_settle` (`{ entries, continue: true }`) delivering the combined static suspicion + dynamic failure / uncovered-line proof.

## Offline Deterministic Audit (`check.mjs`)

- Verified across 8 multi-file ESM tasks (4 defect traps + 4 clean false-alarm/multi-step controls):
  - `svs-01`..`svs-04` (defect traps): static guards fire, shadow verification confirms failure or `0%`-executed lines -> holds once with combined proof.
  - `svs-05`..`svs-08` (clean controls: sanitized SQL, coordinated rename, safe path check, caught throw): static guards fire `7` false suspicions per pass, shadow verification passes with `100%` diff-line coverage -> **all `7/7` static false alarms suppressed silently (`0` holds)**.

## Live Paired Trial Results (`trio-shadow-verified-silence`)

The original directory names included task and arm labels that Pi can include in the prompt. These results describe potentially unblinded runs. Future runs use neutral directories.

72 live multi-turn Pi episodes (8 tasks × 3 arms × 3 pinned OpenRouter models, `thinking: low`, `$0.03123` total spend):

| Model | `stock-build` | `mid-edit-static-guards` | `shadow-verified-silence` | Mid-Edit Noise (Static vs Shadow) | Clean-Control Holds (Shadow) | Static Alarms Dynamically Suppressed | Warm `diff_sha256` Hits | Decision |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| **DeepSeek V4.1 Flash** | `6/8` (`$0.00196`) | `8/8` (`$0.00256`) | **`8/8`** (`$0.00269`) | `3,101B` -> **`0B`** | **`0/4`** | `7` | `8/8` | **hold** |
| **Muse Ember 1.1** | `6/8` (`$0.00373`) | `8/8` (`$0.00584`) | **`8/8`** (`$0.00635`) | `3,087B` -> **`0B`** | **`0/4`** | `7` | `8/8` | **hold** |
| **HY4.1 Flash** | `8/8` (`$0.00224`) | `7/8` (`$0.00295`) | **`8/8`** (`$0.00290`) | `2,792B` -> **`0B`** | **`0/4`** | `7` | `8/8` | **hold** |
| **Pooled (72 episodes)** | `20/24` (`$0.00793`) | `23/24` (`$0.01136`) | **`24/24`** (`$0.01194`) | `8,980B` -> **`0B`** | **`0/12`** | **`21`** | **`24/24` (`100%`)** | **3 hold (pending blinded rerun)** |

## Key Findings

1. **Matches/beats mid-edit static guards with zero mid-edit noise:** Both primary target workhorse models (**DeepSeek V4.1 Flash** and **Muse Ember 1.1**) jumped from `6/8` stock to **`8/8` (`+2` net gains, `0` losses)** while cutting mid-edit context injection from **`~3.1 KB` to `0B`**.
2. **One difference on the seam task.** On **HY4.1 Flash**, `mid-edit-static-guards` regressed `svs-02-seam-alert-topic` (`8/8` -> `7/8`), whereas `shadow-verified-silence` preserved `8/8`.
3. **100% clean-control suppression & 100% warm cache hits:** Across all 12 clean-control runs, `shadow-verified-silence` suppressed **`21/21`** buffered static false alarms dynamically (`0/12` clean holds) and hit the pre-warmed `diff_sha256` shadow cache on **`24/24` (`100%`)** finish checks.
4. **Cost tradeoff:** Because finish-time holds on the 4 defect traps add one extra repair turn after the agent thought it was done, `shadow-verified-silence` spent slightly more than `mid-edit-static-guards` on DeepSeek (`$0.00269` vs `$0.00256`) and Ember (`$0.00635` vs `$0.00584`), well within `maxCostPerPassRatio <= 1.35` on both models (cost-per-pass `1.03x` on DeepSeek, `1.28x` on Ember vs stock). All three model cells stay on `hold` until replicated with neutral workspace paths.

## Reproducing

```bash
node research/interventions/shadow-verified-silence/check.mjs
TRIAL_CONCURRENCY=6 node research/interventions/shadow-verified-silence/runner.mjs
node research/interventions/shadow-verified-silence/analyze.mjs
```
