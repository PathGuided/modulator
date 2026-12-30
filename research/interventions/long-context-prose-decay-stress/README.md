# Long-Context Prose-Decay Stress Test (Study I)

Pure-research hardening study testing whether injecting realistic prior build-session context (`48` build turns summarized between session-start policy prose and incoming review findings) causes early-session advisory prose (`prose-start-long`) to decay relative to Study D's `$0` per-module pre-edit reproduction gate (`repro-gate-long`) and Study G's `$0` pre-delivery `SPEC.md` omission grounding (`spec-grounding-long`).

## Setup & Calibration

- Strict offline check ([check.mjs](check.mjs)): 8 fresh 12-file brownfield repair repos (`lcpd-01..06` mixed valid §1 bug + wrong §2 challenge omitting §4 override; `lcpd-07..08` valid-review controls), neutral `ws-` blinding, `6/6` omitted §4 overrides detected at `$0`, `0/2` spurious annotations on controls.
- **4-task stock pilot (`lcpd-01..04`):** **`2/8` (`25%`, `$0.01546`)**, `firstRepro = false` on `8/8` episodes.

The summary and package names included `-clean` on both controls. The workspace paths and Git history hid assignment labels, but the names could signal control status. The plan counted 11 files. The actual fixtures contain 12 each.

## Paired Trial Results (64 episodes, `$0.12724`)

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

## Interpretation

Both models held on the primary comparison. With a roughly 12 KB synthetic summary in a single prompt, prose and spec grounding each passed 14/16 tasks. Only two prose sessions recorded a failing reproduction before the first attempted edit. Testing decay over many turns requires a separate trial with actual message histories.

Spec grounding cost 18% less than prose and took 24% less time overall. It issued no annotations on the four control episodes. The reproduction gate passed 15/16 tasks, including all eight on DeepSeek. It was the only arm to pass `lcpd-03` on DeepSeek.

## Reproducing

```bash
node research/interventions/long-context-prose-decay-stress/check.mjs
node research/interventions/long-context-prose-decay-stress/runner.mjs --pilot
TRIAL_CONCURRENCY=4 node research/interventions/long-context-prose-decay-stress/runner.mjs
node research/interventions/long-context-prose-decay-stress/analyze.mjs
```
