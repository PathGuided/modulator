# Background Trajectory-Conditioned Program Facts & Shadow Verification (`background-trajectory-facts`)

## 1. What failure did you observe, and where is the evidence?

Across multi-file builds, workhorse models routinely edit a core helper, run the local unit test for the edited file, see green, and stop—missing 2–3 hop barrel callers, zero-import HTTP/pub-sub seam consumers, or untested boundary/error branches in their diff. Conversely, injecting unfiltered static-analysis warnings mid-edit (mirroring the 76–95% false-alarm rates documented in Tencent's BkCheck study and IRIS) burns context tokens and still misses downstream regressions on weaker models.

In our [72-episode paired live Pi evaluation](trials/multifile-shadow-trajectory-facts/observations.json) (`$0.03215` total spend across 3 pinned OpenRouter models):
- **`stock-build`** passed **`16/24` (`66.7%`)** (`8/8` on HY4.1 Flash, `5/8` on DeepSeek V4.1 Flash, `3/8` on Mistral 5 Nano).
- **`cold-static-dump`** (noisy mid-edit SAST control, `17,506` mid-edit bytes injected) passed **`20/24` (`83.3%`)** (`8/8` HY4.1, `8/8` DeepSeek, `4/8` Mistral).
- **`background-trajectory-facts`** passed **`24/24` (`100.0%`, `+8/-0` vs stock, `+4/-0` vs cold-static-dump)** with **`0` mid-edit bytes**, **`24/24` (`100%`) warm `diff_sha256` background cache hits**, and **`0ms` mean finish wait**!

## 2. Which concept explains the gain?

- **Trajectory-Conditioned Program Analysis (intersecting static dependency graphs with live agent read/edit/test events):** Unlike post-hoc batch static analyzers (`CodeQL`, `BkCheck`, `UBITect`), Modulator observes every `read`, `edit`, and `bash` test event in real time. Intersecting a multi-language import/barrel/seam/test graph with the agent's live trajectory suppresses already-inspected callers and verified tests.
- **Latency-Hiding Speculative Shadow Verification (`diff_sha256`-keyed):** Coding agents spend 70–90% of wall-clock time waiting on LLM inference. Running incremental graph refresh + affected-test shadow execution + Node `NODE_V8_COVERAGE` diff-branch coverage asynchronously during LLM think time achieved `24/24` warm cache hits (`0ms` finish wait) and cleanly aborted superseded edits.

## 3. Implementation & Scaling Benchmark

Implemented in [`src/adapters/pi/background-facts.mjs`](../../../src/adapters/pi/background-facts.mjs) and wired opt-in (`backgroundFacts` / `PI_MODULATOR_BACKGROUND_FACTS=1`) into [`src/adapters/pi/pi-hooks.mjs`](../../../src/adapters/pi/pi-hooks.mjs).

On `pi-modulator` itself (**1,006 indexed files**):
- Cold full-workspace graph build (once, in background): **`439ms`**
- Incremental single-file refresh: **`9.5ms`**
- Trajectory intersection query: **`4.3ms`**

Pure zero-dependency Node.js ESM + built-in `NODE_V8_COVERAGE` is already fast enough for repositories up to ~1,000 files without requiring a separate Rust graph binary.

## 4. Trial Results (`trials/multifile-shadow-trajectory-facts/`)

- **Plan Hash:** `741c5643ac81948413270b3b0d3b809c9f5e887da5f9e13438c8a0e3ca28665b`
- **Spend:** `$0.03215` across 72 live Pi sessions (`0` cutoffs, `0` invalid episodes).

| Pinned Model | `stock-build` | `cold-static-dump` | `background-trajectory-facts` | Warm Cache Hits / Mean Wait | Verdict |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` | `8/8` (`$0.00291`) | `8/8` (`$0.00300`, `7316B` mid-edit) | `8/8` (`$0.00357`, `0B` mid-edit) | `8/8` (`0ms`) | **`hold`** (stock at ceiling) |
| `deepseek/deepseek-v4.1-flash-1214` | `5/8` (`$0.00229`) | `8/8` (`$0.00278`, `5337B` mid-edit) | **`8/8` (`+3/-0`, `$0.00362`, `0B` mid-edit)** | `8/8` (`0ms`) | **`advance`** |
| `mistralai/mistral-5-nano` | `3/8` (`$0.00329`, `$0.00110`/pass) | `4/8` (`$0.00366`, `4853B` mid-edit) | **`8/8` (`+5/-0`, `$0.00703`, `$0.00088`/pass, `0B` mid-edit)** | `8/8` (`0ms`) | **`advance`** |
| **Pooled** | **`16/24` (`66.7%`)** | **`20/24` (`83.3%`, `17.5 KiB` mid-edit)** | **`24/24` (`100.0%`, `+8/-0`)** | **`24/24` (`0ms`)** | **2 advance, 1 hold** |

### Post-Trial Empirical Refinement & Target Trio Replication (`trials/workhorse-trio-refined-shadow-facts/`)

Telemetry from Trial 1 revealed that `background-trajectory-facts` held finish once on all `24/24` episodes—including clean controls `btf-07` and `btf-08`—because unread callers still triggered a hold even when `shadow.status === 'passed'` with 100% diff-line execution. We updated `formatBackgroundFactsPacket` (`suppressCallersCoveredByShadowPass = true`, covered in `test/background-facts.test.mjs`) and ran a fresh 72-episode prospective replication (`planHash = 49a7f1cd9a3891fb17dffdb1ac7d21f3851891ba3edf8bcc1e5ada2347e4f890`, `$0.03658` spend) on the three target workhorse models (**DeepSeek V4.1 Flash**, **Muse Ember 1.1**, **HY4.1 Flash**):

| Pinned Model | `stock-build` | `cold-static-dump` | `background-trajectory-facts` (Refined) | Finish Holds (Clean Controls) | Warm Cache Hits / Wait | Verdict |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` | `6/8` (`$0.00247`, `$0.00041`/pass) | `7/8` (`$0.00272`, `5843B`) | **`8/8` (`+2/-0`, `$0.00296`, `$0.00037`/pass)** | `4` (`0/2` clean) | `8/8` (`0ms`) | **`advance`** |
| `meta/muse-ember-1.1` | `7/8` (`$0.00598`) | `6/8` (`-1`, `$0.00572`, `5468B`) | **`8/8` (`+1/-0` vs stock, `+2/-0` vs SAST, `$0.00788`)** | `5` (`0/2` clean) | `8/8` (`0ms`) | **`hold`** |
| `tencent/hy4.1-flash` | `8/8` (`$0.00257`) | `8/8` (`$0.00307`, `6365B`) | `7/8` (`$0.00321`, 1 cutoff) | `2` (`0/2` clean) | `8/8` (`0ms`) | **`retire`** |
| **Pooled** | **`21/24` (`87.5%`)** | **`21/24` (`87.5%`, `17.7 KiB` mid-edit)** | **`23/24` (`95.8%`, `+3/-1`)** | **`11` (`0/6` clean)** | **`24/24` (`0ms`)** | **1 advance, 1 hold, 1 retire** |

The original HY4.1 observation for `btf-01` recorded a passing patch after the session exceeded the 14-turn limit. The scorecard counts this as a cutoff (`C`), retaining its cost and cache telemetry. This accounts for the loss against stock and the HY4.1 retirement decision.

Key takeaways from Trial 2
- **47/48 passes across both trials** (`+2/-0` on DeepSeek Flash with **10% lower cost per pass than stock**, `+1/-0` vs stock and `+2/-0` vs noisy SAST on Muse Ember 1.1).
- **Noisy mid-edit SAST regressed Muse Ember 1.1 (`7/8 → 6/8`)**, empirically confirming the harm of unfiltered mid-edit static analysis warnings.
- **Refined shadow-pass gating eliminated 100% of clean-control holds (`0/6`)** and cut total holds by **54%** (`24 → 11`) while keeping `24/24` warm `diff_sha256` cache hits (`0ms` finish wait).

## Offline Verification

```bash
node --test test/background-facts.test.mjs
node research/interventions/background-trajectory-facts/check.mjs
TRIAL_ID=workhorse-trio-refined-shadow-facts node research/interventions/background-trajectory-facts/analyze.mjs
```
