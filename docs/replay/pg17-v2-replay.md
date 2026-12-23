# PG17 Offline Replay Report (Pi Modulator v2)

This report documents the free (`$0.00` API cost), strictly offline, byte-for-byte deterministic replay of the frozen PostgreSQL 17 system-versioned temporal tables (`pg17-sysver`) traces through the **real** Pi Modulator v2 decision engine, trusted detector registry, and clean universal rule pack.

Per the framework plan (Guarantee 3, Step 2, and Settled Decision #1), this replay validates engine wiring, rule matching, suppression accounting, incomplete-trace handling, and cost reporting before spending on paid interleaved evaluations. It does **not** rerun v0.1, execute tools, infer counterfactual agent behavior, or estimate a treatment effect.

## Provenance & Source Disclosure

| Item | Value |
| --- | --- |
| Engine | `src/core/engine.mjs` (`createEngine`, version `2.0.0`, mode `replay`) |
| Registry | `src/detectors/index.mjs` (`createDefaultRegistry`) |
| Rule Pack | `packs/universal/pack.json` (`pathguided-universal@2.0.0`, 19 rules) |
| Pack SHA-256 | `sha256:e6f0a17315e703e1502604810618e6a45454c8f1760cfa0d1bb211a720eb5159` |
| Replay Engine | `src/replay/replay-engine.mjs` (`replayTrace`, `verifyReplayDeterminism`, 2 fresh runs each) |
| Importer | `src/replay/pg17-importer.mjs` (`importPg17ReportFile`) |
| Scorecard | `src/eval/scorecard.mjs` (`computeScorecard`) |
| Source Replayed | `docs/pg17-sysver/index.html` (embedded `ab-report-data`, 3,045 imported v2 events across 2 runs) |
| Full Pi JSONL Transcripts | Not committed in this repository and not present locally; `scripts/pg17-replay.mjs --jsonl <path>` supports full `events.jsonl` transcripts directly when downloaded from the `proof-pg17-sysver-v1` release bundle |
| API / Inference Cost | `$0.00` (zero network calls, zero model calls, zero live tool execution, zero injected bytes) |

## Determinism & Summary Results

Both frozen PG17 runs were replayed twice through fresh `createEngine` instances and verified byte-for-byte identical.

| Metric | `vanilla-1` (`arm=vanilla`) | `profiled-1` (`arm=profiled`) |
| --- | --- | --- |
| Model | `deepseek/deepseek-flash` | `deepseek/deepseek-flash` |
| Completed turns / Timeline turns | `367` / `368` (`1` trailing unclosed turn excluded) | `527` / `527` (`0` excluded) |
| Historical exit code / Wall time | Exit `143` (45.0m cutoff, `2700.07s`) | Exit `0` (`78.6m`, `4713.26s`) |
| Historical grader checks / Pass | `26/28` (`pass: false`) | `28/28` (`pass: true`) |
| Historical spend / Cache hit share | `$1.8179` (`$1.817892`) / `99.3%` | `$2.6720` (`$2.671992` summed from turns; `$2.671991` reported) / `99.4%` |
| Imported v2 events | `1,121` (`build-1` turns `0–368`) | `1,924` (`build-1` `0–365`, `review-1` `366–421`, `repair-1` `422–527`) |
| Determinism check (`2x`) | **PASS** | **PASS** |
| Determinism SHA-256 | `sha256:d0fd9144eb600e5fddc981d334de8e5b139ff9e123c2573e82cc7d9326a75228` | `sha256:8a9895d4212766b132cabeec0aef4ac31dea60d1cf9537191a230b18290070fb` |
| Total opportunities | `236` | `221` |
| Selected (proposed) / Suppressed | `5` / `231` | `11` / `210` |
| Delivered / Failed | `0` / `0` (offline replay never delivers) | `0` / `0` (offline replay never delivers) |
| Injected bytes | `0` (`start: 0`, `mid-session: 0`) | `0` (`start: 0`, `mid-session: 0`) |
| Proposed bytes (selected / all opps) | `387 B` / `23,971 B` | `848 B` / `21,601 B` |
| Distinct rules triggered | `3` | `6` (`7` distinct across both runs) |
| Trace incomplete | `true` (`timeout`, `truncated_output`, `missing_observations`, `unclosed_tool_call`) | `true` (`truncated_output`, `missing_observations`) |
| Trace redacted / Exact-input replayable | `false` / `false` (`236` records) | `false` / `false` (`221` records) |
| Unclosed tool calls | `1` (`turn 368`, `seq 1119`, `bash`, `call_00_HalWSfHzO2Ls8PovTOuy8204`) | `0` |

## Rule-by-Rule Funnel Breakdown

### `vanilla-1` (`build-1`, turns `0–368`, 1,121 events)

| Rule | Opps | Selected (Proposed) | Suppressed | Suppression Reasons | Win | Late | Miss | Inc | Unk | Unm | None | Injected Bytes |
| --- | ---: | ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `batch-calls` | 222 | 2 | 220 | `session_limit: 220` | 0 | 0 | 0 | 0 | 222 | 0 | 0 | 0 |
| `environment-facts` | 1 | 1 | 0 | — | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 0 |
| `use-edit-tools` | 13 | 2 | 11 | `cooldown: 2`, `session_limit: 9` | 0 | 0 | 0 | 0 | 13 | 0 | 0 | 0 |
| **Total** | **236** | **5** | **231** | **`cooldown: 2`, `session_limit: 229`** | **0** | **0** | **0** | **0** | **235** | **0** | **1** | **0** |

Selected opportunities in `vanilla-1`:
- Turn `0` (`build-1`/`build`, `start`): `environment-facts` (`tell`, `proposed`, `13 B`, response `none`)
- Turn `82` (`build-1`/`build`, `tool_result`): `batch-calls` (`tell`, `proposed`, `103 B`, response `unknown`)
- Turn `90` (`build-1`/`build`, `tool_result`): `batch-calls` (`tell`, `proposed`, `103 B`, response `unknown`)
- Turn `97` (`build-1`/`build`, `tool_result`): `use-edit-tools` (`tell`, `proposed`, `84 B`, response `unknown`)
- Turn `110` (`build-1`/`build`, `tool_result`): `use-edit-tools` (`tell`, `proposed`, `84 B`, response `unknown`)

### `profiled-1` (`build-1` `0–365` → `review-1` `366–421` → `repair-1` `422–527`, 1,924 events)

| Rule | Opps | Selected (Proposed) | Suppressed | Suppression Reasons | Win | Late | Miss | Inc | Unk | Unm | None | Injected Bytes |
| --- | ---: | ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `batch-calls` | 51 | 2 | 49 | `session_limit: 49` | 0 | 0 | 0 | 0 | 51 | 0 | 0 | 0 |
| `edit-mismatch` | 5 | 5 | 0 | — | 0 | 0 | 0 | 0 | 5 | 0 | 0 | 0 |
| `environment-facts` | 1 | 1 | 0 | — | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 0 |
| `missing-path` | 1 | 1 | 0 | — | 0 | 0 | 0 | 0 | 1 | 0 | 0 | 0 |
| `review-live-probe` | 53 | 1 | 52 | `session_limit: 52` | 0 | 0 | 0 | 0 | 53 | 0 | 0 | 0 |
| `trace-callers` | 110 | 1 | 109 | `session_limit: 109` | 0 | 0 | 0 | 0 | 110 | 0 | 0 | 0 |
| **Total** | **221** | **11** | **210** | **`session_limit: 210`** | **0** | **0** | **0** | **0** | **220** | **0** | **1** | **0** |

Selected opportunities in `profiled-1`:
- Turn `0` (`build-1`/`build`, `start`): `environment-facts` (`tell`, `proposed`, `13 B`, response `none`)
- Turn `122` (`build-1`/`build`, `tool_result`): `edit-mismatch` (`tell`, `proposed`, `75 B`, response `unknown`)
- Turn `184` (`build-1`/`build`, `tool_result`): `edit-mismatch` (`tell`, `proposed`, `75 B`, response `unknown`)
- Turn `186` (`build-1`/`build`, `tool_result`): `edit-mismatch` (`tell`, `proposed`, `75 B`, response `unknown`)
- Turn `189` (`build-1`/`build`, `tool_result`): `edit-mismatch` (`tell`, `proposed`, `75 B`, response `unknown`)
- Turn `214` (`build-1`/`build`, `tool_result`): `batch-calls` (`tell`, `proposed`, `103 B`, response `unknown`)
- Turn `225` (`build-1`/`build`, `tool_result`): `batch-calls` (`tell`, `proposed`, `103 B`, response `unknown`)
- Turn `304` (`build-1`/`build`, `tool_result`): `edit-mismatch` (`tell`, `proposed`, `75 B`, response `unknown`)
- Turn `366` (`review-1`/`review`, `tool_result`): `trace-callers` (`tell`, `proposed`, `94 B`, response `unknown`)
- Turn `367` (`review-1`/`review`, `tool_result`): `review-live-probe` (`tell`, `proposed`, `105 B`, response `unknown`)
- Turn `503` (`repair-1`/`build`, `tool_result`): `missing-path` (`tell`, `proposed`, `55 B`, response `unknown`)

### Universal Pack Rules With Zero Opportunities (`12` of `19` across both runs)

| Rule | Event / Detector | Why 0 Opportunities on `docs/pg17-sysver/index.html` |
| --- | --- | --- |
| `review-brief` | `start` (`role: review`) / `always` | Importer models `profiled-1` as one session (`start` only at turn 0 in `build-1`); no separate `review` `start` event is emitted. |
| `block-root-traversal` | `tool_call` (`find`, `ls`, `grep`) / `broad_traversal_blocked` | Historical `profiled-1` turn 3 ran broad traversal inside a `bash` command rather than native `find`/`ls`/`grep` tools. |
| `recover-truncated-write` | `tool_result` (`write`) / `file_incomplete` | Requires adapter-captured `file_excerpts` parse checks (missing in historical preview). |
| `offload-large-output` | `tool_result` / `output_over` (`16 KB` or `300` lines) | Report previews truncate tool results to ~320 chars (`max` bytes far below threshold). |
| `shell-output-compact` | `tool_result` (`bash`) / `long_shell_output` (`8,193 B` or `121` lines) | Report previews truncate tool results to ~320 chars. |
| `green-checkpoint` | `tool_result` (`build`) / `tests_regressed_twice` | Requires adapter-captured `test_runs` observations (missing in historical preview). |
| `diff-hygiene` | `tool_result` (`build`) / `diff_unclean` | Requires adapter-captured `git_state` observations (missing in historical preview). |
| `inspect-diff` | `tool_result` (`build`) / `tests_passed_diff_unread` | Requires adapter-captured `test_runs` and `git_state` observations (missing in historical preview). |
| `triage-findings` | `finish` (`review`, `needs-fix`) / `blocking_findings_over` | Preview `modulator_complete_review` lacks structured `finish.review_result.findings`. |
| `trace-test-flaw` | `finish` (`review`, `needs-fix`) / `only_test_findings` | Preview `modulator_complete_review` lacks structured `finish.review_result.findings`. |
| `escalate-advisory` | `finish` (`review`, `pass`) / `defect_marked_advisory` | Preview `modulator_complete_review` lacks structured `finish.review_result.findings` (and historical verdict was `needs-fix`). |
| `fresh-self-review` | `finish` (`build`) / `diff_not_reviewed` | Requires adapter-captured `git_state` (`diff_sha256`) observations (missing in historical preview). |

## Explicit Gaps, Incomplete Traces, and Unmeasured/Unknown Markers

1. **Vanilla turn-368 exit-143 cutoff**: `vanilla-1` hit the 45.0-minute wall-clock timeout (`exit 143`, `2700.07s`) mid-command on turn `368` after `367` completed turns while running its `sysver` test suite. The importer emits the unclosed `tool_call` (`turn=368`, `seq=1119`, `tool=bash`, `call_id=call_00_HalWSfHzO2Ls8PovTOuy8204`) and a terminal `finish` event with `finish_status: "timeout"`. The replay trace explicitly marks `incomplete: true`, `incomplete_reasons: ["timeout", "truncated_output", "missing_observations", "unclosed_tool_call"]`, and `unclosed_tool_calls.length === 1`.
2. **320-character preview truncation**: `docs/pg17-sysver/index.html` shortens command arguments and first result blocks to 320 characters plus a truncation marker (`543` truncated calls in `vanilla-1`, `780` in `profiled-1`; `643` event-level `incomplete_reason` gaps in `vanilla-1`, `905` in `profiled-1`). Truncation hides oversized outputs (`offload-large-output`, `shell-output-compact`) and hides `write_text`/`open(..., 'w')` calls that appeared past byte 320 in `profiled-1`'s historical `stop_shell_patching` turns (`162`, `166`, `450`, `462`).
3. **Missing v2 adapter observations**: Historical logs were recorded before v2 adapters existed, so every imported event carries `observations.missing_observations: ["file_excerpts", "directory_listings", "git_state", "test_runs"]` (plus `"start_prompt_prefix"` on turn 0).
4. **Why armed expectations are `unknown` (not `within_window` / `miss`)**: Under `schema/record.schema.json`, any record whose trace carries `cancelled`, `timeout`, or `missing_observations` is forbidden from claiming `within_window`, `late_pass`, `miss`, or `cleared_finish_gate: true`. The real v2 engine and replay normalizer therefore record all `235` vanilla and `220` profiled armed expectation opportunities as `unknown`, and only `environment-facts` (which has no `expect` clause) as `none`.
5. **Deterministic execution vs `trace.replayable: false`**: Offline replay execution on the imported stream is 100% byte-for-byte deterministic (identical SHA-256 across fresh engine runs). At the same time, both `result.trace.replayable` and every `record.trace.replayable` are explicitly `false` (with `redacted: false`) because `missing_observations` prevents exact reproduction of the full v2 adapter input set.

## Comparison vs Earlier Throwaway Prototype & Historical v0.1 Run

| System | Pack / Ruleset | Vanilla Selected | Profiled Selected | Distinct Selected Rules | Response Accounting | Notes |
| --- | --- | ---: | ---: | ---: | --- | --- |
| **Historical v0.1 run** (`docs/pg17-sysver/index.html`) | `deepseek-official-v2` (18-rule profile) | `0` (vanilla arm) | `34` recorded actions (`6` artifacts + `28` messages; `21,109 B` in timeline; `summary.json` reported `0 B`) | 13 action IDs | Live run (not offline replay) | Unequal time (`45.0m` vs `78.6m`) and stages (no review/repair in vanilla); cannot isolate guidance effect |
| **Throwaway format prototype** (`pi-modulator-rule-format/replay.mjs`) | 30-rule study sketch (13 preview triggers active; 17 skipped) | `25` | `27` | `12` | `1` observed / `12` miss / `1` inc / `9` unm / `2` none (vanilla); `4` obs / `7` miss / `0` inc / `10` unm / `6` none (profiled) | Custom preview-only regex detectors; separate simulated sessions per phase; no v2 schema/missing-observation invariants |
| **Real v2 engine** (`scripts/pg17-replay.mjs`) | `pathguided-universal@2.0.0` (19 clean rules, all executable in registry) | `5` (`236` opps) | `11` (`221` opps) | `7` | `235` unknown / `1` none (vanilla); `220` unknown / `1` none (profiled) | Strict v2 contracts, fail-closed `missing_observations` guard, real `is_error` gating, verified SHA-256 determinism |

Key reasons the real v2 counts differ from the throwaway prototype:
- **`missing-path` (`0` vanilla, `1` profiled vs prototype `9` / `9`)**: The prototype matched `ENOENT|No such file or directory` on any result text, including multi-path `grep` calls that succeeded (`is_error: false`) and `/tmp` probes. Real v2 `path_not_found` requires `is_error === true`, eliminating all 15 vanilla false positives and 10 of 11 profiled false positives (keeping only `profiled-1` turn `503`).
- **`edit-mismatch` (`5` profiled vs prototype `4` selected + `1` cooldown)**: Real `packs/universal/pack.json` sets `cooldown_turns: 2` on `edit-mismatch` (vs the prototype's 5-turn default), so all 5 failed `edit` calls in `profiled-1` (turns `122`, `184`, `186`, `189`, `304`) are selected.
- **`use-edit-tools` (`2` vanilla, `0` profiled vs prototype `10` vanilla, `0` profiled)**: Real `packs/universal/pack.json` caps `use-edit-tools` at `per_session: 2` (`cooldown_turns: 5`), so vanilla selects 2 of 13 opportunities (2 suppressed by `cooldown`, 9 by `session_limit`). In `profiled-1`, the 9 preview-visible `RE_SHELL_REWRITE` matches occur during `review-1` (turns `387–393`), where `use-edit-tools` (`role: "build"`) does not apply, and the 4 historical build-phase Python patch commands had their write calls truncated past 320 chars in `argsPreview`.
- **Per-phase `start` events & study-only rules**: The prototype opened fresh simulated sessions for `review-1` and `repair-1` (firing `environment-facts`, `edge-case-reminder`, and `review-brief` multiple times) and included study rules not in the clean universal pack (`edge-case-reminder`, `batch-lookups`, `batch-calls-review`). Real v2 `importPg17Run` preserves one session ID per run with one turn-0 `start` event.

## Wave 1 Bugs Caught & Fixed by This Replay

Running the real v2 engine against `docs/pg17-sysver/index.html` immediately uncovered two Wave 1 accounting/trace bugs before any paid runs:

1. **Double-counted session spend and tokens (`src/replay/pg17-importer.mjs`)**: Both `importPg17Run` and `importPiJsonl` emitted per-turn `usage` deltas on each turn's last `tool_result` *and* cumulative run totals on the terminal `finish` event. Because `src/core/state.mjs` sums `event.usage` additively, the scorecard initially reported `$3.6320` for vanilla (vs actual `$1.8179`) and `$5.3440` for profiled (vs actual `$2.6720`), with ~2x tokens. Fixed so terminal `finish.usage` emits only unemitted turn deltas (such as vanilla's unclosed turn 368) plus `elapsed_ms`, restoring exact token and spend totals (`$1.817892` vanilla, `$2.671992` profiled).
2. **`trace.replayable` mismatch (`src/replay/replay-engine.mjs` vs `src/core/state.mjs`)**: `replay-engine.mjs` computed `result.trace.replayable = !redacted` (`true` for PG17) while `src/core/state.mjs` computed `record.trace.replayable = !redacted && !reasons.includes('missing_observations')` (`false`), causing trace-level and record-level replayability flags to disagree. Aligned `replay-engine.mjs` (and `mergeTraceIncompleteReasons` in `src/core/state.mjs`) so both consistently report `replayable: false` when `redacted` or `missing_observations` is present.

## How to Reproduce at `$0`

Requires Node.js `>=22.19`. Zero installation, zero API keys, zero network access:

```sh
# 1. Run the real v2 offline PG17 replay (includes 2x determinism verification)
node scripts/pg17-replay.mjs

# 2. Verify byte-for-byte identical JSON output across consecutive invocations
diff -u <(node scripts/pg17-replay.mjs --json) <(node scripts/pg17-replay.mjs --json)

# 3. Replay a full Pi --mode json JSONL transcript when available locally
node scripts/pg17-replay.mjs --jsonl /path/to/events.jsonl --label pg17-vanilla-full --exit-code 143 --timed-out

# 4. Run the automated replay & determinism test suite
npm test
```
