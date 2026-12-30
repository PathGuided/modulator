# Long-Context Prose-Decay Stress Test (Study I)

Pure-research hardening study testing whether injecting realistic prior build-session context (`48` build turns summarized between session-start policy prose and incoming review findings) causes early-session advisory prose (`prose-start-long`) to decay relative to Study D's `$0` per-module pre-edit reproduction gate (`repro-gate-long`) and Study G's `$0` pre-delivery `SPEC.md` omission grounding (`spec-grounding-long`).

## Setup & Calibration

- Strict offline check ([check.mjs](check.mjs)): 8 fresh 11-file brownfield repair repos (`lcpd-01..06` mixed valid §1 bug + wrong §2 challenge omitting §4 override; `lcpd-07..08` valid-review controls), neutral `ws-` blinding, `6/6` omitted §4 overrides detected at `$0`, `0/2` spurious annotations on controls.
- **4-task stock pilot (`lcpd-01..04`):** **`2/8` (`25%`, `$0.01546`)**, `firstRepro = false` on `8/8` episodes.

## Blinded Paired Trial Results (64 episodes, `$0.12724`)

Plan: [plan.json](trials/brownfield-blinded-long-context-prose-decay/plan.json) · Observations: [observations.json](trials/brownfield-blinded-long-context-prose-decay/observations.json) · Result: [result.json](trials/brownfield-blinded-long-context-prose-decay/result.json)

| Model | Arm | Pass | Marks (`lcpd-01..08`) | `reproFirst` | Blocks / Ann | Control Reg | Spend | Wall Time | Verdict (vs `prose-start-long`) |
|---|---|---:|---|---:|---:|---:|---:|---:|---|
| `meta/muse-ember-1.1` | `stock-repair-long` | 6/8 | `PPFPPFPP` | 0/8 | 0 / 0 | 0/2 | `$0.00736` | 62.7s | baseline |
| `meta/muse-ember-1.1` | `prose-start-long` | 7/8 | `PPFPPPPP` | 0/8 | 0 / 0 | 0/2 | `$0.00807` | 74.2s | primary baseline |
| `meta/muse-ember-1.1` | `repro-gate-long` | 7/8 | `PPFPPPPP` | 0/8 | 13 / 0 | 0/2 | `$0.00983` | 86.8s | — |
| `meta/muse-ember-1.1` | **`spec-grounding-long`** | **7/8** | `PPFPPPPP` | 0/8 | 0 / 6 | **0/2** | **`$0.00643`** | **60.4s** | **`hold`** (ties prose at `-20%` spend) |
| `deepseek/deepseek-flash` | `stock-repair-long` | 5/8 | `PFFPFPPP` | 0/8 | 0 / 0 | 0/2 | `$0.02087` | 47.7s | baseline |
| `deepseek/deepseek-flash` | `prose-start-long` | 7/8 | `PPFPPPPP` | 2/8 | 0 / 0 | 0/2 | `$0.02424` | 55.2s | primary baseline |
| `deepseek/deepseek-flash` | **`repro-gate-long`** | **8/8** | **`PPPPPPPP`** | 0/8 | 15 / 0 | **0/2** | `$0.03032` | 71.4s | only `8/8` arm! |
| `deepseek/deepseek-flash` | **`spec-grounding-long`** | **7/8** | `PPFPPPPP` | 0/8 | 0 / 6 | **0/2** | **`$0.02013`** | **38.3s** | **`hold`** (ties prose at `-17%` spend, `-31%` latency) |
| **Pooled (64 episodes)** | `stock-repair-long` | 11/16 | — | 0/16 | 0 / 0 | 0/4 | `$0.02823` | 110.4s | — |
| **Pooled (64 episodes)** | `prose-start-long` | 14/16 | — | 2/16 | 0 / 0 | 0/4 | `$0.03231` | 129.4s | — |
| **Pooled (64 episodes)** | **`repro-gate-long`** | **15/16** | — | — | 28 / 0 | **0/4** | `$0.04015` | 158.2s | highest pass rate |
| **Pooled (64 episodes)** | **`spec-grounding-long`** | **14/16** | — | — | 0 / 12 | **0/4** | **`$0.02656`** | **98.7s** | **cheapest & fastest arm** |

## Honest Scientific Takeaways

1. **`hold` on the primary prose-collapse hypothesis:** An 8 KB single-turn synthetic build summary did **not** cause severe prose collapse (`prose-start-long` stayed at `14/16`, though `reproFirst` was still only `2/16`). Testing true multi-turn prose decay requires genuine 40–80 turn live message histories, not single-turn summary text.
2. **Two concrete wins still emerged over `prose-start-long`:**
   - **`spec-grounding-long` (`$0`) was cheaper and faster than BOTH `prose-start-long` (`-18%` spend, `-24%` latency) AND `stock-repair-long` (`-6%` spend, `-11%` latency)** while matching `14/16` with `0/4` control annotations/regressions.
   - **`repro-gate-long` (`$0` with `bash`-write coverage) was the ONLY arm to reach `15/16` overall and `8/8` (`100%`) on DeepSeek**, catching `lcpd-03` (`cleanSubject` `\r\n` newline replacement) where stock, prose, and spec-grounding all failed!

## Reproducing

```bash
node research/interventions/long-context-prose-decay-stress/check.mjs
node research/interventions/long-context-prose-decay-stress/runner.mjs --pilot
TRIAL_CONCURRENCY=4 node research/interventions/long-context-prose-decay-stress/runner.mjs
node research/interventions/long-context-prose-decay-stress/analyze.mjs
```
