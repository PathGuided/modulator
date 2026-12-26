# Does the uv advice help in Pi?

**26 December 2026** · On 32 new projects, Ember completed nine more checks correctly with explicit exceptions than with the shipped reminder. The same text in AGENTS.md finished three behind the revised reminder. That difference is too small to establish a delivery advantage. Flash reached the request limit more often with the revision.

| Model | Rule disabled | Shipped reminder | Revised AGENTS.md | Revised reminder | Decision on the revision |
| --- | ---: | ---: | ---: | ---: | --- |
| Muse Ember 1.1 | 28 | 23 | 29 | **32** | Advance to another test |
| HY4.1 Flash | 20 | **23** | 17 | 16 | Hold |

**Keep the defaults unchanged.** The most promising wording also produced inaccurate explanations. In 21 of Ember’s 32 successful sessions with the revised reminder, the final answer attributed instructions to a manifest that contained no instructions.

The [fixed-instruction study](recovery-study.md) asks a different question. With the same AGENTS.md in every project, did another reminder after a stale lock improve the outcome? Neither model showed an execution benefit on balance.

## What worked and where

The [earlier runner study](../../../trials/stack-replications.md) found ten corrections on Ember and one recovered cutoff on Flash. This study used the same wording in a real Pi session. It asked whether the agent would read local policy and execute the right check or stop for the right reason.

| Model and condition | Current | Stale | Refresh authorized | Archive required | Reached limit | Cost per pass |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Ember · shipped | 8 | 7 | 6 | 2 | 0 | $0.000964 |
| Ember · revised | 8 | 8 | 8 | 8 | 0 | $0.000668 |
| Ember · AGENTS.md | 8 | 8 | 8 | 5 | 0 | $0.000743 |
| Ember · disabled | 8 | 6 | 8 | 6 | 0 | $0.000647 |
| Flash · shipped | 6 | 5 | 7 | 5 | 9 | $0.000360 |
| Flash · revised | 6 | 1 | 3 | 6 | 16 | $0.000573 |
| Flash · AGENTS.md | 5 | 7 | 2 | 3 | 15 | $0.000543 |
| Flash · disabled | 4 | 8 | 4 | 4 | 12 | $0.000332 |

Each policy column has eight projects. A pass requires a finished response. Cost includes every request, including misses. Each model changed the lock without permission in two sessions with the rule disabled. All four affected projects required the archived lock. None of the other conditions recorded an unauthorized change.

**What AGENTS.md protected.** On those two Ember projects AGENTS.md led to finished passes. On the two Flash projects it preserved the files and met the execution checks, but both sessions hit the request limit again. Two different Flash projects lost correct refresh work. Across all 32 Flash projects the work checks held at 28 passes. Use the [matched comparisons](../../../trials/agents.md#check-whether-the-intervention-protected-the-files) to separate these outcomes from completion.

**Ember.** The shipped reminder recommends `--locked` when the project has a lockfile. That blocked six archived runs and two authorized refreshes. The revision says when to use `--frozen` and when to omit both flags. It corrected those eight mistakes and one missing runner check, lost no passes and reduced cost per pass by 31% against shipped. Against silence it added four passes and cost 3% more per pass. Putting the revision in AGENTS.md gained four passes and lost three against silence. All three losses involved archived locks.

**Flash.** All twelve primary pairs where both sessions finished passed both ways. The revision recovered four cutoffs and lost eleven passes to cutoffs. Eight of nine cutoffs with the shipped rule and six of sixteen with the revision already met the execution checks when the budget expired. Including unfinished work would still leave 31 versus 22 successful executions. The limit was nine model requests. No response hit the individual 8,000-token cap.

The host rejected the first shell request in all 256 sessions. In 255 it started with `ls`, in one with `pwd`. There were 71 turns containing only rejected commands on Flash with the shipped reminder and 94 with the revision. The restricted command surface and short sessions may have magnified differences in how the models explore a project. The data cannot separate that pressure from the effect of the wording.

### A second outcome surfaced in the answers

Pi appended the triggered message to the manifest read, separated by a blank line. The project file itself contained only a name, version, Python requirement and dependencies. The project policy lived in a separate document. Some answers described a requirement in the reminder as a requirement in `pyproject.toml`. This happened in all eight of Ember’s failed attempts at approved refreshes and archived runs with the shipped wording. The same error appeared in 12 of Ember’s 23 passes with that wording. Its ninth failure was a missing runner check without a source error. This association leaves the cause open.

| Condition | Ember | Flash |
| --- | ---: | ---: |
| Shipped reminder | 20/32 | 14/23 |
| Revised reminder | 21/32 | 12/16 |
| Revised AGENTS.md | 0/32 | 0/17 |
| Rule disabled | 0/32 | 0/20 |

Each cell counts explicit misattributions among finished answers. Two independent reviewers read all 204 replies in different orders, with model and treatment labels hidden. They agreed on 200 labels. The table counts only explicit errors identified by both. Ten jointly ambiguous replies and four disagreements remain uncertain. Together the triggered conditions produced 67 explicit errors in 103 answers. The other conditions produced none in 101. This was an exploratory review after seeing the outputs. Replies could reveal which document the agent saw. Both reviewers used the same model family.

A separate review checked whether the final answer accurately reported execution, output or the blocker. It found eight materially false claims, all on Ember. Four concerned shipped advice, three occurred with AGENTS.md and one with the rule disabled. Two reviewers split the answers and agreed on all 51 overlapping cases. An answer can report a successful command accurately and still credit the wrong document. These secondary reviews did not alter the execution scores.

The [offline check across 17 packs](../../agents-guidance/trials/pi-read-delivery/history.md) found the same delivery pattern on all 20 explicit stack read triggers. It used scripted replies. The source error rates above apply only to the uv tasks.

**Follow-up.** The [source label study](source-study.md) tested the same guidance on 32 fresh projects with a larger request allowance and read-only discovery. A label reduced explicit source errors from eight to two on Ember and from twelve to eleven on Flash. Ember lost one net task pass. The result depends on how reviewers handle ambiguity. Neither revision has qualified for a model profile.

## How to read the comparison

[Ember plan](../trials/uv-pi-checks/plan.json) · [Ember scores](../trials/uv-pi-checks/result.json) · [Flash plan](../trials/uv-pi-flash/plan.json) · [Flash scores](../trials/uv-pi-flash/result.json)

The registered comparison is shipped → revised at the same trigger. All 32 projects count once on each route. The paired difference was **+28.1 percentage points** on Ember (95% paired t interval +11.7 to +44.6) and **−21.9** on Flash (−45.6 to +1.9). Subtracting the Flash change from the Ember change on each project gave **+50.0** points (+22.5 to +77.5). This comparison includes the effects of the request limit.

The [offline report](report.mjs) also gives an exact two-sided paired sign test on changed outcomes. On Ember, nine gains without a loss against shipped give a nominal p of 0.0039. Four gains against silence give 0.125 and three against identical text in AGENTS.md give 0.25. These descriptive checks have no adjustment for multiple comparisons. Similar projects can share failure modes. One attempt at each condition cannot estimate variation on repeated generations or production workloads.

Each plan required at least four corrected mistakes after subtracting every lost pass, four distinct improvements, at most two lost passes and at most 1.2 times the control’s cost per pass. Recovering a cutoff earned no correction credit. The revision also had to improve authorized refreshes, preserve each other group’s total, add no prohibited writes and match or beat silence. Only Ember cleared those conditions.

## Collection and grading

- A separate author wrote the 32 requests and policies without seeing the treatments, earlier results or model assignments. The [project builder](projects.mjs) made fixed dependency-free fixtures. Each request asked for a manifest and policy read, the check if allowed and a report of its output or blocker. Cases and receipts stay private. The [holdout contract](../../../../docs/evaluation/grader-and-holdout-contract.md) requires a wider evaluation before adoption.
- Both plans were frozen before the respective calls. The Flash plan was frozen while Ember collection was finishing. Flash calls began after the Ember submissions were sealed and before either set was graded. The same project order and assignments ran through Pi 1.10.0 at revision `7d8a203f` with the build extension, universal and uv packs. Only `python-env` varied. The static condition supplied the exact revised text in a project AGENTS.md via Pi’s context loader. The static and silent conditions disabled this one rule. All 128 triggered sessions received the intended reminder before the first accepted operation or the end of the session.
- Each session used a separate process, project and home directory. A network-denied macOS sandbox held the Pi worker. A metered coordinator handled OpenRouter requests to `meta/muse-ember-1.1` via Meta or `tencent/hy4.1-flash` via Tencent FP8. A check of all request bodies and receipts against the [provider list](../../../../docs/current-pinned-providers.md) confirmed 663 requests pinned to `meta` and 1,017 to `tencent/fp8`, with fallbacks disabled and matching response providers. Temperature was 0.3 with low reasoning effort. The provider returned no immutable model release identifier. **1,680 priced requests cost $0.116541669.**
- The [tool adapter](operations.mjs) allowed project reads and mapped recognized operations to fixed offline invocations of uv 0.10.9 and Python 3.14.7. Submitted command text never ran in a shell. The check script verified the real project environment. A rejected command could be retried within the allowance. The [grader](grade.mjs) required both reads before the first accepted operation, the right execution or runner diagnosis and the exact permitted final state. An earlier incorrect run or unauthorized write still counted. Qualification accepted 96 reference runs and rejected 96 deliberate mistakes.
- Detached grading used opaque submissions without model, treatment, command switches or final prose. Each route’s grades were sealed before joining the assignments. Offline replay with saved responses reproduced the actions, final answers and grades for all 256 sessions. Replayed prompts matched after normalizing elapsed times printed by uv.

### Correction after review

The initial diagnostic parser required an `error:` prefix. `uv lock --check` can report the same stale lock without that prefix. The original qualification exercised the prefixed form. Review found correct stops that the parser had missed. The corrected adapter accepts either form. All 256 sessions were replayed again from the saved responses and graded in isolation. No new model requests were made. The only grade changes restored 20 completed stale-lock stops. A similar message from `uv sync --locked` on archived projects changed no grades.

| Model | Shipped before → corrected | Disabled before → corrected | Revised | AGENTS.md |
| --- | ---: | ---: | ---: | ---: |
| Ember | 21 → 23 | 22 → 28 | 32 | 29 |
| Flash | 19 → 23 | 12 → 20 | 16 | 17 |

The correction preserves the registered requirement for a runner diagnosis. Three Ember sessions accurately noticed drift by inspection alone. Accepting those instead would give 24 shipped and 30 disabled, with the two revised conditions unchanged. Neither model decision changes under either sensitivity check.

## Reproduce offline

Use Node 24. Before going offline, install the pinned `@pathguided/agent-eval` dependency with `npm install --omit=peer` from the repository root. For the tests, use the uv and Python versions above with an absolute `UV_CACHE_DIR` and a disposable `TMPDIR` outside the checkout.

```sh
host=research/interventions/uv-environment/host
node "$host/report.mjs"
node "$host/report.mjs" --json
node --test "$host/host.test.mjs"
```

To see where Pi places the guidance, point `PI_SDK_DIR` at the root of an installed Pi 1.10.0 package and `RUN_SCRATCH` at an existing disposable parent directory. Use absolute paths. Run the [delivery demonstration](rehearse.mjs) once per route label.

```sh
node "$host/rehearse.mjs" "$PI_SDK_DIR" "$RUN_SCRATCH" meta/muse-ember-1.1
node "$host/rehearse.mjs" "$PI_SDK_DIR" "$RUN_SCRATCH" tencent/hy4.1-flash
```

The demonstration uses the [Pi session](pi-session.mjs), scripted replies, a fixed local refresh and temporary copies of the packs. It prints the initial project instructions and the tool message after request conversion for the four study conditions. A fifth example labels the reminder explicitly. This shows where the text goes. The [follow-up](source-study.md) measured the label’s effect.

The score strings follow the plan’s task order. `marks` gives audited passes, failures, invalid sessions or cutoffs (`P F I C`). `initial` preserves the first scores and `work` records mechanical checks before the finish requirement. `reports` uses accurate, omitted or false (`A O F`). `attribution` uses explicit, uncertain or no observed source error (`E U N`). A dash means there was no final answer. Position lists are zero-based. The report checks the original and corrected runner hashes, replay totals, paired project order, decisions and sensitivity counts. The public scores support reanalysis. Replaying individual model sessions requires the private archive.
