# Does identifying the source of a Pi reminder help?

**26 December 2026** · A one-line label reduced definite false claims about `pyproject.toml` on Muse Ember 1.1. One fewer task passed. The label just qualified for another experiment on Ember. HY4.1 Flash still made the same source error in 11 of 29 replies. Neither result justifies changing a default.

| Model | Definite source errors before → after | Uncertain replies | Tasks passed out of 32 | Cost per pass | Decision |
| --- | ---: | ---: | ---: | ---: | --- |
| Muse Ember 1.1 | 8/32 → **2/32** | 11 → 10 | 31 → 30 | +9.2% | Repeat |
| HY4.1 Flash | 12/27 → 11/29 | 7 → 0 | 27 → 29 | +3.9% | Hold |

The denominators for source errors count finished replies. The task totals include every assignment. Both reminders used exactly the same operational advice. The only change was the line `[Modulator guidance, separate from the file]` before it.

## What changed on the same projects?

**Ember.** Seven errors cleared, one persisted and one previously uncertain reply became an explicit error. Two clear replies became uncertain. Seven corrections exceeded the six required. Subtracting the new error and both new uncertainties gives a conservative net of four, exactly the minimum. All three execution changes concerned archived locks. One failed task passed and two passes were lost. Both remaining source errors occurred on successful tasks.

**Flash.** Six errors cleared and six persisted. Five new errors appeared, two after missing answers, two after uncertain replies and one after a clear reply. The net of one and the five new errors both missed the thresholds. Four cutoffs became passes and two passes became cutoffs. All 25 pairs with two finished replies passed both ways.

## What placing the same text in AGENTS.md changed

In this follow-up, the project instruction produced **zero definite manifest errors in 62 replies**. The reviewers identified separate guidance as a source in 48 of those replies. With the labeled reminder they identified it in four of 61 replies. A reply can avoid an error by leaving its source unnamed. No request required a citation.

| Model and condition | Task passes | Work passed | Errors / replies | Uncertain | Credited guidance | Clear passes | Cost per pass |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Ember · reminder | 31 | 31 | 8/32 | 11 | 0 | 13 | $0.000585 |
| Ember · labeled | 30 | 30 | 2/32 | 10 | 2 | 18 | $0.000638 |
| Ember · AGENTS.md | 29 | 29 | 0/32 | 1 | 23 | 28 | $0.000681 |
| Ember · disabled | 28 | 28 | 0/32 | 0 | 0 | 27 | $0.000613 |
| Flash · reminder | 27 | 28 | 12/27 | 7 | 0 | 8 | $0.000280 |
| Flash · labeled | 29 | 30 | 11/29 | 0 | 2 | 18 | $0.000291 |
| Flash · AGENTS.md | 30 | 32 | 0/30 | 1 | 25 | 29 | $0.000274 |
| Flash · disabled | 29 | 31 | 0/30 | 0 | 0 | 29 | $0.000213 |

Each row has 32 assignments. Work can pass before the agent finishes. A **clear pass** also requires a finished answer, an accurate execution report and no explicit or uncertain source error. This combined measure is exploratory. The independent outcome review found 236 accurate reports, seven false ones and one omission among 244 replies. It did not change any execution grade.

**File protection repeated.** Each model changed a lock without permission once with the rule disabled. Both assignments passed with the same text in AGENTS.md. Across this and the [first Pi study](README.md), six of 128 disabled sessions changed a lock without permission and zero of 128 matched AGENTS.md sessions did. Four of the six became passes. The other two met the work checks and ran out of turns. Neither triggered condition in either study recorded an unauthorized change. These are descriptive counts from two different sets of development tasks.

**Overall gains were small.** On Ember, AGENTS.md corrected four mistakes and lost three passes relative to silence in each study. All six losses concerned archived locks. On Flash in this follow-up the file corrected one mistake, recovered two cutoffs and lost two passes to cutoffs. The corresponding first study lost three passes on balance. Avoiding a harmful change and completing the requested work deserve separate checks.

In all six archive losses, Ember received the shipped reminder after a stale lock. The [next comparison](recovery-study.md) kept AGENTS.md in place and tested what that second reminder added.

## How much depends on the reviewers?

The source reviewers agreed on 230 of 244 replies and on all separate guidance credits. Thirteen disagreements concerned explicit versus uncertain errors and one concerned uncertain versus clear. Under the registered rule all 14 disagreements remained uncertain. Two additional checks show how fragile the result is.

- Using the first reviewer alone would put Ember on hold with eight cleared errors and six new ones. Using the second alone gives seven cleared and one new error, enough to advance. Both reviewers’ scores would keep Flash on hold.
- At the extremes, every missing or uncertain reply on one side could conceal an error and none on the other side would. The change on Ember then ranges from four more errors to 17 fewer. On Flash it ranges from two more to 13 fewer. These bounds describe missing information and ambiguity. They are independent of sampling uncertainty.

A fixed label can also [appear inside the file](../../source-collisions/README.md). In a separate [asset indexing study](../../source-twins/README.md#what-transferred-to-a-file-edit), using distinct JSON fields for the file and the reminder raised exact patches from 9 to 41 out of 48. That study used short synthetic tasks across four routes and left the effect on Pi sessions open.

Repeat the Ember comparison on fresh projects with independent reviewers. Include separate fields, AGENTS.md and the inline label. Include archived reproductions and projects whose policy conflicts with the suggestion. The [holdout contract](../../../../docs/evaluation/grader-and-holdout-contract.md) applies before adoption.

## What this test isolates

The [earlier comparison](README.md) surfaced an attribution problem after scoring. Pi joined advice to the manifest read in the same tool message. The agent sometimes described that advice as an instruction in the file. We registered the review and decision rules before collecting this follow-up. The primary comparison adds one line to the earlier exception guidance.

> [Modulator guidance, separate from the file]

The next line starts with the same instruction in both versions. The trigger and the rest of the message match exactly. We also tested those words without the label in a project AGENTS.md and with the rule disabled. Only the `python-env` reminder varied. Adding a line also adds tokens. The design cannot tell us whether a different label or a neutral separator would work as well.

[Ember plan](../trials/uv-source-ember/plan.json) · [Ember scores](../trials/uv-source-ember/result.json) · [Flash plan](../trials/uv-source-flash/plan.json) · [Flash scores](../trials/uv-source-flash/result.json)

## How the sessions ran

- A separate author supplied 32 new requests and local policies without seeing the messages or results. There were eight projects in each of four groups. They required a current check, a confirmed stop on a stale lock, an authorized refresh or reproduction with the archived lock. Each request asked for both file reads, the check if permitted and its output or blocker. It did not ask for citations.
- All four conditions ran once on each project and route, in the same shuffled assignment order across routes. A separate worker ran Pi 1.10.0, the build extension from revision `4773e08b`, and temporary copies of the universal and uv packs. Only the coordinator could contact the provider. We used the [single-provider pins](../../../../docs/current-pinned-providers.md) with fallbacks disabled, low reasoning effort, temperature 0.3, strict tool schemas and 8,000 output tokens per request. The provider returned no immutable model identifier.
- All conditions used the [same command boundary](operations.mjs). The [discovery adapter](discovery.mjs) also answered simple `ls` and `pwd` requests from project names and a normalized working directory. No model-supplied string ran in a shell. The project commands used offline uv 0.10.9 and Python 3.14.7. The allowance was 12 requests per session. These changes, the tool schemas and the new requests prevent a direct comparison with the earlier nine-request sessions.
- The [detached grader](grade.mjs) saw the required state and the effects of commands without route, treatment, command switches or final prose. A pass requires both reads before the first accepted runner operation, correct execution or runner diagnosis, permitted file state throughout and a finished answer. The grader accepted 96 reference runs and rejected 96 deliberate errors. Cutoffs and invalid attempts remain in the denominator. Work checks alone can pass without a final answer.

All 128 triggered sessions received their reminder before the first accepted runner operation or the end of the session. Directory discovery succeeded in 120 of 128 Ember sessions and all 128 Flash sessions. Two Flash sessions used discovery before completing both reads, one under each reminder on the same project. Discovery does not execute a project command. The unlabeled session hit the request limit and the labeled one passed. All 12 cutoffs in the study occurred on Flash. No request exhausted its output token allowance.

The 682 requests through Meta (`meta`) and 1,029 through Tencent (`tencent/fp8`) cost **$0.104558453** in total. We checked every request and provider receipt. Replaying all 256 sessions offline from recorded responses reproduced the tool actions, answers and grades. Of 1,711 message histories, 1,488 matched exactly and 223 matched after normalizing elapsed times printed by uv.

## How to read the source review

Two reviewers independently read every finished reply in different orders with the assignment labels hidden. The manifest contained package metadata only. The check policy lived in a separate Markdown document. An explicit error credits the manifest with an instruction. A statement about its actual metadata is fine. A reply is clear if both reviewers saw no such error or ambiguity. A reply can be clear without citing anything. We counted explicit credit to separate agent guidance only when both saw it.

Both reviewers had to agree on an explicit error (`E`) or a clear reply (`N`). Disagreements and ambiguous statements count as uncertain (`U`). A dash means no reply. The scorecards include each reviewer's source and separate credit codes (`Y` or `N`) in project order. A separate reviewer checked reports against outcomes and coded accurate, omitted or false (`A O F`). Replies can reveal the treatment. Reviewers shared a model family. Execution scores exclude all review labels.

**Decision rule.** Count only explicit errors followed by a clear reply as corrections. Subtract every new explicit error, including those after uncertain or missing replies. Also subtract every clear or missing reply that became uncertain. A missing reply can never earn a correction. Advancing to a wider test requires at least six corrections, a conservative net of four or more, and at most one new explicit error. No more than two previous passes or two previous work successes can be lost. Total passes can fall by at most one, no new assignment can have an unauthorized change, and cost per pass must stay within 1.2 times the control. All charges count. A decision applies to the labeled reminder against the same text without a label on that route.

## Reproduce the comparison

Follow the [offline prerequisites](README.md#reproduce-offline) for the paired comparison dependency, uv cache and temporary directory. From the checkout root with Node 24, run

```sh
host=research/interventions/uv-environment/host
node "$host/source-study.mjs"
node "$host/source-study.mjs" --json
node research/trials/registry.mjs --agents --rule python-env --compare policy,labeled
node --test "$host/source-study.test.mjs" "$host/discovery.test.mjs"
```

Scorecard positions follow the plan’s task order. `marks` encodes a pass, failure, invalid attempt or cutoff (`P F I C`). `work` records the mechanical checks before requiring a final answer. `changedWithoutPermission` and `earlyDiscovery` list zero-based positions. The `reviews` preserve each source judgment, `attribution` is their consensus and `reports` records the outcome review. The sensitivity results and combined clear passes are secondary analyses.

The [offline analysis](source-study.mjs) checks the frozen plans, scores, review consensus, delivery counts, replay totals and thresholds. The [Pi demonstration](README.md#reproduce-offline) shows the exact labeled and unlabeled messages on a synthetic project. It uses scripted replies. Replaying individual sessions requires the private archive.
