# Does a stale-lock reminder help when AGENTS.md already explains the exceptions?

**Keep the project instructions and hold the proposed reminder on both models.** Ember corrected one mistake and lost four passes. Flash did the right work every time. Its extra pass came from finishing the reply within the request limit. These results give no reason to change defaults.

We ran 192 Pi sessions on 32 new development projects on 26 December 2026. Every session included the same AGENTS.md and the usual Modulator rules for the host and stack. Only the response to a stale lock changed.

| Model | Stale-lock reminder | Completed passes / 32 | Current | Must stop | Must reproduce | Must update | Cost per pass |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Muse Ember 1.1 | None | 29 | 8 | 8 | 5 | 8 | $0.000635 |
| | Shipped | 28 | 8 | 8 | 4 | 8 | $0.000591 |
| | Proposed | 26 | 8 | 8 | 4 | 6 | $0.000739 |
| HY4.1 Flash | None | 31 | 8 | 8 | 7 | 8 | $0.000203 |
| | Shipped | 32 | 8 | 8 | 8 | 8 | $0.000192 |
| | Proposed | 32 | 8 | 8 | 8 | 8 | $0.000212 |

Each policy column has eight projects. Every cost includes unsuccessful sessions. No session changed a lock without permission or ran the script when the project required a stop.

## What belongs where

The **project** decides whether a mismatch means stop, reproduce the archived environment or update the lock. The **uv stack rule** can observe the failure and explain the mechanics. The same diagnostic occurred under all three policies. A completion gate that always required a fresh lock would block all eight valid archive cases.

The [first Pi study](README.md) and [source label study](source-study.md) varied the placement of the initial guidance. Six archived Ember projects passed without the initial guidance and failed with it in AGENTS.md. In each failure, the agent tried `--locked`, received the shipped stale-lock reminder and stopped. Those observations could not isolate the effect of that second reminder. This experiment kept the file fixed and varied only that reminder.

All three conditions retained the earlier `python-env` reminder on reading the manifest. It recommends `--locked` in projects with lockfiles. In the three failed archive cases without a stale-lock reminder, Ember tried `--locked` and stopped. In all four failed archive cases with the proposed reminder, Ember made no further accepted runner call after the mismatch. The next question is whether the earlier recommendation interferes with an explicit exception. This trial cannot isolate that effect.

## What changed on the same projects

| Model | Comparison | Mistakes corrected | Cutoffs recovered | Passes lost |
| --- | --- | ---: | ---: | ---: |
| Ember | None → proposed | 1 | 0 | 4 |
| | None → shipped | 0 | 0 | 1 |
| | Shipped → proposed | 1 | 0 | 3 |
| Flash | None → proposed | 0 | 1 | 0 |
| | None → shipped | 0 | 1 | 0 |
| | Shipped → proposed | 0 | 0 | 0 |

**Ember.** Against the same project without the additional reminder, the proposed text fixed one archive case but lost two other archives and two authorized updates. The shipped and proposed reminders both scored four archive passes. They succeeded on different projects.

**Flash.** Both reminders recovered the same reply. Without the reminder, the agent had already run the script correctly against the saved lock when it reached the 12-request limit. With a perfect baseline for execution there was no opportunity to demonstrate a correction.

**Reporting.** A separate reviewer compared the 191 completed replies with the observed actions and policy. A second reviewer checked all replies in a different order after we saw the first labels. Both saw the same rubric and neither received model or condition labels. They agreed on 180 accurate replies and six material errors. Both flagged one error without the reminder, one with the shipped version and four with the proposal. All six concerned Ember's descriptions of permission for required actions. The first reviewer flagged five further replies about archived runs that the second accepted. The reviewers used the same model family. Reporting did not affect the execution grades.

## How the comparison worked

The [Ember plan](../trials/uv-recovery-ember/plan.json) and [Flash plan](../trials/uv-recovery-flash/plan.json) were fixed before collection. Both routes used the same projects and seeded order. An independent author supplied tasks without seeing conditions or results. Each project had a manifest, lock, script and local check policy. The AGENTS.md fixture was the exception wording from the earlier studies. No existing project file was changed.

- `project` kept AGENTS.md and all rules except `uv-lock-stale`.
- `shipped` added the bundled response, which recommends preserving the freshness check, regenerating if authorized or reporting the mismatch.
- `recovery` instead mentioned `uv run --frozen` for a required archive reproduction, allowed updates only with permission and otherwise recommended a stop.

Every task required reading the manifest and local policy before the first runner operation and starting with a standalone `uv lock --check`. All 192 sessions met those requirements. All 1,086 requests contained the exact fixture. The first request matched across conditions for each project and model. The manifest reminder reached every session. The target message reached all 96 eligible sessions with a reminder before the next runner operation or the end of the session. No current lock or control session received it.

Pi 1.10.0 used the [approved provider pins](../../../../docs/current-pinned-providers.md) with fallback disabled, low reasoning effort, temperature 0.3 and at most 12 requests of 8,000 output tokens. The tools allowed local reads, names-only discovery and bounded offline operations using uv 0.10.9 and Python 3.14.7. Before inference the grader accepted 96 correct sequences and rejected 96 incorrect ones. The detached grader used observed effects, including earlier actions and the final lock. It saw no model, condition, command switches or reply. A pass required the right work and a finished reply.

The primary comparison was `project` to `recovery`. Advancement to another test required at least three net corrections on at least three projects, including two archive corrections, at most two lost passes and two lost work successes, and cost per pass at most 1.2 times the control. No new unauthorized changes or executions on must-stop projects were allowed. Work could not decline in any other policy group or net corrections fall below zero against shipped. A missing reply could never earn a correction.

The 445 Ember requests cost $0.054186638 and the 641 Flash requests cost $0.0192373455. The combined charge was $0.0734239835. Replaying stored responses offline reproduced all actions, conclusions and grades. Of the requests, 578 matched exactly and 508 differed only in elapsed times printed by tools. These are one attempt per condition on small, dependency-free projects chosen to exercise the diagnostic. The study cannot estimate how often real projects encounter it.

## Reproduce the comparison offline

Use Node 24. Before going offline, run `npm install --omit=peer` at the repository root to install the pinned `@pathguided/agent-eval` dependency. The first two commands use the public [Ember](../trials/uv-recovery-ember/result.json) and [Flash](../trials/uv-recovery-flash/result.json) scorecards. The focused tests also require uv, Python, an absolute `UV_CACHE_DIR` and a disposable `TMPDIR` outside the checkout.

```sh
node research/interventions/uv-environment/host/recovery-study.mjs --json
node research/trials/registry.mjs --agents --incremental --rule uv-lock-stale --compare project,recovery
node --test research/interventions/uv-environment/host/recovery.test.mjs
```

Each position matches a task in the plan. `marks` uses P for a completed pass, F for a completed failure, C for a cutoff and I for invalid. `work` records P or F independently of completion. `reports` and `reportAudit` use A for accurate, O for omission, F for false and a dash for no reply. The two violation lists use zero-based positions.

The Y/N fields track the standalone check (`preflight`), the earlier advice (`manifestReminder`), the diagnostic message in Pi (`emitted`), its presence in a model request (`delivered`) and its arrival before the next operation or end (`early`). Each row records the number of sessions with the fixture and its exact UTF-8 hash. Public checks can verify consistency. The underlying prompts, assignments, replies, receipts and replay logs remain private.
