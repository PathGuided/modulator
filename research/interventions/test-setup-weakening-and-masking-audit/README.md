# In-Session `FAIL → PASS` Test-Setup Weakening & Zero-Turn Masking-Path Audit (Study 6B)

## Motivation

Microbenchmark 002 (`run-2026-12-30` on MikroORM) surfaced two distinct post-failure verification hazards:

1. **Test-setup weakening (`T124–125`):** When an outer-work interaction test failed at `T124`, DeepSeek deleted the inner `update()` and `flush()` calls before the exception at `T125`, turning 32 tests green by removing the exact multi-operation interaction that exposed the bug.
2. **Alternate-path masking (`T113–117`):** `rollback()` restored pending operations, then `postCommitCleanup()` immediately wiped them — yet the test passed because a managed parent rediscovered the child through a cascade, masking the silent loss of independent root entities.

## Prototype ([`prototype/setup-weakening.mjs`](prototype/setup-weakening.mjs))

QuickJS-bundle safe, `$0`-LLM mechanism reusing [`splitIntoTestBlocks`](../../../src/test-blocks.mjs) — **strictly `0` extra builder turns**:

1. **`diffFailingToPassingTestBlocks`:** Snapshots parsed test blocks on failed test runs; when a subsequent run transitions `FAIL → PASS`, flags `[test-setup-weakened]` if state-mutating lifecycle steps (`update`, `flush`, `commit`, `rollback`, `save`, `persist`, `delete`, `retry`, `savepoint`, `Promise.all`) or assertions were removed from the previously failing block — while staying silent on legitimate typo repairs or assertion additions (`0` false alarms verified in `check.mjs`).
2. **Zero-turn isolated-reviewer audit block (`formatWeakeningAndMaskingAuditBlock`):** Surfaces `[test-setup-weakened]` diffs at priority 1 and adds a concise 1-line `[MASKING_PATH_CHECK]` cue whenever production diffs touch rollback/cleanup/flush/cache/retry logic.

## Blinded Paired Trial (`brownfield-blinded-weakening-masking-audit`)

- **Design:** 8 blinded MikroORM-analog isolated code review scenarios in neutral `ws-` temp dirs (`3` `FAIL → PASS` setup-operation deletions + `3` cascade/cache/shallow-ref masking defects + `2` complete verified baselines including legitimate test-typo fix `tswm-07` and MikroORM T122–124 independent-root fix `tswm-08`), 2 arms (`stock-reviewer` vs `weakening-and-masking-audit`, `0` builder turns), 2 production endpoints, 32 episodes (`$0.04206` spend).
- **Stock Pilot Calibration:** 4-task stock pilot passed `4/8` (`50%`, DeepSeek `0/4`, Ember `4/4`, `0` cutoffs, `0` invalid JSON).

### Results

| Model | Arm | Pass Rate | Setup-Weakening Caught | Masking Caught | Complete-Baseline False Alarms | Builder Extra Turns | Total Time | Spend | Decision |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-flash` | `stock-reviewer` | 5/8 (62.5%) | 1/3 | 2/3 | 0/2 | 0 | 37.9s | $0.01310 | baseline |
| `deepseek/deepseek-flash` | **`weakening-and-masking-audit`** | **8/8 (100.0%)** | **3/3** | **3/3** | **0/2** | **0** | **36.0s (-5.2%)** | $0.01773 | **`advance` (+3 net)** |
| `meta/muse-ember-1.1` | `stock-reviewer` | 7/8 (87.5%) | 3/3 | 3/3 | 1/2 | 0 | 50.5s | $0.00608 | baseline |
| `meta/muse-ember-1.1` | `weakening-and-masking-audit` | 7/8 (87.5%) | 3/3 | 2/3 | **0/2** | **0** | **42.5s (-15.7%)** | **$0.00515 (-15.4%)** | `hold` (0 FP) |

### Key Takeaways

1. **Perfect `8/8 (100%)` on DeepSeek Flash at `0` builder turns (`+3` net wins, `0` losses, `advance`):** Caught all three setup-weakening deletions (`tswm-01..03`) and all three cascade/cache/reference-masking defects (`tswm-04..06`, including the direct MikroORM `postCommitCleanup` parent-cascade analog `tswm-04`), with `0/2` false alarms.
2. **Zero false alarms across both models (`0/4`):** Both legitimate typo repairs (`tswm-07`) and independent-root retry implementations (`tswm-08`) were approved `4/4` times — even eliminating Ember's stock false alarm on `tswm-07` while cutting Ember review spend by `-15.4%`.
3. **Production recommendation:** Graduate `diffFailingToPassingTestBlocks` and the 1-line `[MASKING_PATH_CHECK]` cue directly into the isolated reviewer audit packet (zero builder holds/turns).

## Reproduction

```bash
node research/interventions/test-setup-weakening-and-masking-audit/check.mjs
node research/interventions/test-setup-weakening-and-masking-audit/runner.mjs --pilot
TRIAL_CONCURRENCY=4 node research/interventions/test-setup-weakening-and-masking-audit/runner.mjs
node research/interventions/test-setup-weakening-and-masking-audit/analyze.mjs
```
