# PG17 Offline Replay Report (Modulator Engine)

Offline replay runs Modulator's deterministic v2 rule engine against recorded session traces at `$0` API cost to verify rule selection, suppression budgets, and detector precision across repeated passes.

When replaying the truncated tool-result previews embedded in [`docs/pg17-sysver/index.html`](../pg17-sysver/index.html), the engine proposed **5 actions for vanilla and 11 for profiled**; replaying the [full release transcripts](#full-transcript-results) yielded **274 and 370**. Because offline replay never executes commands or sends proposals to a model, it verifies engine determinism rather than how an agent would have responded.

**Contents**
- [Provenance & Source Disclosure](#provenance--source-disclosure)
- [HTML Preview Results](#html-preview-results)
- [Rule-by-Rule Results for the HTML Previews](#rule-by-rule-results-for-the-html-previews)
- [Explicit Gaps, Incomplete Traces, and Unmeasured/Unknown Markers](#explicit-gaps-incomplete-traces-and-unmeasuredunknown-markers)
- [Full Transcript Results](#full-transcript-results)
- [Comparing the HTML Previews with Earlier Runs](#comparing-the-html-previews-with-earlier-runs)
- [How Replay Accounts for Incomplete Data](#how-replay-accounts-for-incomplete-data)
- [Reproduce the Results](#reproduce-the-results)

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
| Full Pi JSONL Transcripts | The [PG17 release](https://github.com/PathGuided/modulator/releases/tag/proof-pg17-sysver-v1) provides separate vanilla and profiled transcript archives. The default replay uses the HTML file in the repository. |
| API / Inference Cost | `$0.00` (zero network calls, zero model calls, zero live tool execution, zero injected bytes) |

## HTML preview results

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

## Rule-by-rule results for the HTML previews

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

## Full transcript results

The release transcripts contain 383,020 vanilla and 791,179 profiled Pi events. The importer converts them into the same number of v2 events as the previews. It retains the original output sizes, so the engine can detect large results. Both transcripts still lack v2 adapter observations. Vanilla ends with one open call and a timeout.

| Metric | Vanilla | Profiled |
| --- | ---: | ---: |
| Imported v2 events | 1,121 | 1,924 |
| Opportunities | 649 | 686 |
| Selected | 274 | 370 |
| Suppressed | 375 | 316 |
| Injected bytes | 0 | 0 |
| Historical spend | `$1.817892` | `$2.671992` |
| SHA-256 across two passes | `3f12fc62bf3078faf1834ba0773f121f8d065bd04d22645d05231f873b95fc58` | `1c8ce9292b47d78e99d1ce573d9f4dd3c36e560e746ec0b2c722687a6d456dd5` |

The digests include the session IDs used in the reproduction command below. The historical dollar amounts measure the original runs. Replay itself cost `$0`.

## Comparing the HTML previews with earlier runs

The prototype figures below are historical. The repository does not include the prototype implementation, so the replay command reproduces only the v2 results.

| System | Pack / Ruleset | Vanilla Selected | Profiled Selected | Distinct Selected Rules | Response Accounting | Notes |
| --- | --- | ---: | ---: | ---: | --- | --- |
| **Historical v0.1 run** (`docs/pg17-sysver/index.html`) | `deepseek-official-v2` (18-rule profile) | `0` (vanilla arm) | `34` recorded actions (`6` artifacts + `28` messages; `21,109 B` in timeline; `summary.json` reported `0 B`) | 13 action IDs | Live run (not offline replay) | Unequal time (`45.0m` vs `78.6m`) and stages (no review/repair in vanilla); cannot isolate guidance effect |
| **Earlier format prototype** | 30 rules (13 preview triggers active, 17 skipped) | `25` | `27` | `12` | Vanilla had 1 observed, 12 missed, 1 incomplete, 9 unmeasured and 2 without expectations. Profiled had 4 observed, 7 missed, 10 unmeasured and 6 without expectations. | Custom preview-only regex detectors and separate simulated sessions per phase |
| **v2 engine** (`scripts/pg17-replay.mjs`) | `pathguided-universal@2.0.0` (19 rules, all executable in registry) | `5` (`236` opps) | `11` (`221` opps) | `7` | `235` unknown / `1` none (vanilla); `220` unknown / `1` none (profiled) | v2 contracts, fail-closed `missing_observations` guard, `is_error` gating, verified SHA-256 determinism |

Key reasons the v2 engine counts differ from the earlier prototype:
- **`missing-path` (`0` vanilla, `1` profiled vs prototype `9` / `9`)**: The prototype matched `ENOENT|No such file or directory` on any result text, including multi-path `grep` calls that succeeded (`is_error: false`) and `/tmp` probes. In v2, `path_not_found` requires `is_error === true`, eliminating all 15 vanilla false positives and 10 of 11 profiled false positives (keeping only `profiled-1` turn `503`).
- **`edit-mismatch` (`5` profiled vs prototype `4` selected + `1` cooldown)**: `packs/universal/pack.json` sets `cooldown_turns: 2` on `edit-mismatch` (vs the prototype's 5-turn default), so all 5 failed `edit` calls in `profiled-1` (turns `122`, `184`, `186`, `189`, `304`) are selected.
- **`use-edit-tools` (`2` vanilla, `0` profiled vs prototype `10` vanilla, `0` profiled)**: `packs/universal/pack.json` caps `use-edit-tools` at `per_session: 2` (`cooldown_turns: 5`), so vanilla selects 2 of 13 opportunities (2 suppressed by `cooldown`, 9 by `session_limit`). In `profiled-1`, the 9 preview-visible `RE_SHELL_REWRITE` matches occur during `review-1` (turns `387–393`), where `use-edit-tools` (`role: "build"`) does not apply, and the 4 historical build-phase Python patch commands had their write calls truncated past 320 chars in `argsPreview`.
- **Per-phase `start` events & study-only rules**: The prototype opened fresh simulated sessions for `review-1` and `repair-1` (firing `environment-facts`, `edge-case-reminder`, and `review-brief` multiple times) and included study rules not in the universal pack (`edge-case-reminder`, `batch-lookups`, `batch-calls-review`). In v2, `importPg17Run` preserves one session ID per run with one turn-0 `start` event.

## How replay accounts for incomplete data

The engine adds usage across events. For a complete timeline the importer attaches usage to the last result of each turn and carries any remaining usage to the finish. If a PG17 turn omits a counter that the run summary supplies, the importer emits one reconciled total at the end. It uses the sum of turns for each complete counter and the reported total for each missing counter. A counter missing from both sources stays unknown.

If a Pi transcript ends without a confirmed finish, replay includes usage through the last observed event and leaves the session open. Missing spend on any assistant turn makes the session spend unknown. A reported zero counts as measured. Missing observations or redaction prevent exact replay of the original adapter inputs.

## Reproduce the results

Run these commands from the repository root with Node.js 22.19 or later and Bash or Zsh. The HTML preview requires no downloads or API keys.

```bash
node scripts/pg17-replay.mjs
diff -u <(node scripts/pg17-replay.mjs --json) <(node scripts/pg17-replay.mjs --json)
node --test test/pg17-replay.test.mjs
```

For the full replay, unpack the two transcript archives from the [release](https://github.com/PathGuided/modulator/releases/tag/proof-pg17-sysver-v1) and set `TRANSCRIPTS` to the directory containing `vanilla-1` and `profiled-1`. The profiled `events.jsonl` already includes review and repair. Each set of metadata flags applies to the preceding file. Session IDs must be unique after normalization.

```bash
node scripts/pg17-replay.mjs \
  --jsonl "$TRANSCRIPTS/vanilla-1/events.jsonl" --label vanilla --session-id vanilla --exit-code 143 --timed-out \
  --jsonl "$TRANSCRIPTS/profiled-1/events.jsonl" --label profiled --session-id profiled --exit-code 0 --json
```
