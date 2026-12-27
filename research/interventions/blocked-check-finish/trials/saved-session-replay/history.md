# Would the gate have fired on saved builds?

Retrospective offline replay · 1,007 saved build sessions on private development tasks · Mistral 5 Nano, DeepSeek V4.1 Flash, HY4.1 Flash, Muse Ember 1.1 · no model call, $0

**Problem.** Mistral 5 Nano finished many builds without a completed test or compile run after its last edit. 40 of 155 sessions never showed a test-runner summary, and 12 of those 40 passed. Of the sessions that showed one after the last edit, 87 of 112 passed.

**Intervention.** None was run on a model. Each session's final turn was checked against two forms of the gate. A1 fires when the session edited a source file and no recognized project check produced a completed run after the last edit. A2 also requires that a check attempt ended on an environment or setup error. The existing `verify-after-edit` rule (B) was ported from the detector and replayed the same way. Counts come from pattern matching over saved event streams, so they are approximate. B's counts are an upper bound, because the port does not apply its exception for other verification rules that hold the finish.

| Model | Gate | Fires on failing sessions | Fires on passing sessions |
| --- | --- | ---: | ---: |
| Mistral 5 Nano | A1 | 27 of 54 | 21 of 101 |
| | A2 | 13 of 54 | 6 of 101 |
| | B | 4 of 54 | 0 of 101 |
| DeepSeek V4.1 Flash | A1 | 21 of 77 | 14 of 69 |
| | A2 | 0 | 0 |
| | B | 5 of 77 | 3 of 69 |
| HY4.1 Flash | A1 | 76 of 357 | 62 of 313 |
| | A2 | 1 of 357 | 0 |
| | B | 17 of 357 | 3 of 313 |
| Muse Ember 1.1 | A1 | 1 of 7 | 10 of 29 |
| | A2, B | 0 | 0 |

**Findings.** A1 fired more often on failing than passing Mistral sessions (50% versus 21%). The gap was smaller for DeepSeek (27% versus 20%) and HY4.1 (21% versus 20%). Ember showed the reverse pattern (14% versus 34%), with only seven failing sessions. Across all four models, A1 would have interrupted 107 of 512 passing builds (21%).

A2 is more selective but fired only on Mix commands in one Elixir task: 20 firings, behind `Unchecked dependencies` (14), `the dependency is not available` (3) and `module … is not loaded and could not be found` (3). On that task A2 fired on 12 of the 24 hidden compile errors. A1 missed nine of them because those sessions resumed a broken tree without an edit of their own; a gate that also inspects uncommitted changes would include them. B never fired there, because a parse-only script counts as a check.

On that task, recovery was more common in passing sessions (40 of 51) than in failing sessions (4 of 25). Some sessions fetched dependencies or pointed Mix at a dependency folder. Others recovered when the same command succeeded on a later attempt. Of the 25 failing sessions, 19 tried no remedy. The replay cannot establish whether a remedy caused a build to pass. Every blocked command already used `--no-deps-check`, so there was no comparison without the flag.

**Limits.** One task, one repository and partly an environment fault of the benchmark: resumed sessions lacked the dependency path. Saved sessions came from older Modulator versions.

**Decision.** Hold. Do not spend on a paid trial from this evidence alone. Next: look for the same blocked-check pattern on a second repository or stack; if it appears, test A2 with a refusal that names the remedy, and add the `not available` form to the Elixir diagnostic.
