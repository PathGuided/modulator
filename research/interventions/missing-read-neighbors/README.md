# Can a builder recover from a missing read without listing the directory?

## Evidence and transfer gate

The [native read calibration](../go-diagnostic-repair/README.md) led us to inspect how missing paths reach a builder. Rejected paths in that restricted study are not evidence that the shipping harness has the same failure. A concrete gap in the harness is independently observable. When a read misses, `src/harness/session.mjs` emits `File not found:`. The universal detector in `src/detectors/helpers.mjs` recognizes that text. The directory observer in `src/adapters/pi/observations.mjs` recognizes several other missing path forms but omits this one. Test whether the difference matters in the actual next provider request.

- Transfer approximate matching from information retrieval to file navigation. The delivered fact is a set of existing directory entries. A related name can save an extra directory scan. Similar names can also steer a builder toward the wrong module.
- At the host boundary normalize only the missing read signal. Compare this with a separate change to the order of listed names using the first unresolved component. Score the lost opportunity before considering another ranking policy. Keep the original tool error, file permissions, listing boundary, reminder budgets and controls intact. Never silently change what is opened.
- The production inputs are a failed read, its path, the nearest permitted containing directory and entries observable there. The mechanism knows no task labels, intended replacements or file contents. A check must cover missing directories, dense siblings, unrelated errors and successful reads.
- Run the active harness with Pi file tools on multi-file repositories and inspect what survives into the next turn. Separate delivering a useful name from selecting it and from patch acceptance. Require a clean reference and at least three rejected faulty responses before registration. Use disjoint calibration and a prospective offline screen before considering a live model study.

## [Active harness replay](trials/handoff/result.json)

**Advance to a model navigation study.** When the harness could not find a file, the next request contained a missing-path reminder with `[unavailable]` in all 18 stock cases. Matching the exact read error supplied the existing observations. The detector shows up to 20 names from the first 40 alphabetic entries, drawn from a listing capped at 100. A target near the end of a directory was still often missing.

| Observer and selection | Target visible | Target first | Total reminder bytes |
| --- | ---: | ---: | ---: |
| Shipped | 0/18 | 0 | 1,206 |
| Recognize the error | 5/18 | 1 | 7,964 |
| Six alphabetical neighbors | 13/18 | 1 | 3,218 |
| Six nearest by edit distance | 16/18 | 14 | 2,950 |

The [plan](trials/handoff/plan.json) compares ranking with recognition alone. Ranking gained eleven cases without losing any, and three more cases passed than with six entries around the alphabetical insertion point. It missed the reordered name `signals-mobile.test.mjs` and a directory beyond the first 100 entries. A displayed alternative could still distract a model from a better target. These are reminder bytes, not model charges.

The worker runs a fresh two-turn session for each arm and missing read, using Pi file tools, the active universal pack and real temporary Git checkouts. It changes the observer in memory only. File and directory names reproduce the immediate siblings at project revision `3aadd232`. The files have placeholder contents. Missing parent cases score the intended next component including its directory suffix. No rule opens an alternative or expands the filesystem boundary. The second scripted turn exists to observe delivery. A successful read of another sibling can satisfy the current `path_found` expectation and earns no credit here.

The 18 deliberate errors concentrate on the test directory. They cannot establish natural incidence. A separate small and crowded directory calibrated recognition at 1/2. Both ranked arms delivered 2/2. The stock check delivered 0/2. A spelling pilot was excluded. This study covers only the exact relative-path error in the headless harness. Other adapters, native errors and absolute paths can differ.

## Reproduce

From the repository root, with Git history containing the pinned tree, Node 24 and Pi 1.10 installed, run the following offline checks. They use temporary directories, remove each when done, and make no provider requests.

```sh
study=research/interventions/missing-read-neighbors
node "$study/check.mjs"
node "$study/analyze.mjs"
node "$study/analyze.mjs" --verify
```

The analyzer checks the aggregate verdict. Verification also replays all 72 sessions. Ranks are one-based in task order and zero means absent. The grader checks the exact name as a separate entry, rejects invented names and verifies the captured listing against Git.

## Navigation after the miss

The offline gain matters to a builder only if it changes the next action. Test the same observer in `src/adapters/pi/observations.mjs` on fresh generated source directories. Use the active harness to capture the failed read and the delivered reminder, then ask for the next tool call with the Pi read and harness Bash declarations. Identify the intended module from its responsibility in the task and the stale reference. The observer still sees only the request path and the directory.

Measure a direct next read. Extra discovery may be prudent, particularly for abbreviated names with plausible siblings. Count opening the wrong existing file separately. Compare recognition alone with edit distance. If a route qualifies on two disjoint calibration cases, retain both shipped behavior and an equal-count alphabetical neighborhood on fresh cases. Include whole-word omissions and swapped words, where preliminary cross-project enumeration exposed losses. Verify correct reads and reject wrong siblings, stale names and discovery actions before registration. No commands proposed by a model are executed.

### [Calibration result](trials/calibration/result.json)

**Hold both routes.** Neither qualified for the four-arm follow-up. No model opened a wrong sibling via a scored direct action. Seven of eight first calls used Bash outside the narrow literal `cat` rule. These calls earned F for the direct action endpoint. They may still have found the file or its callers. We retained the action class only, so we cannot infer their effect or how often a directory listing was avoided.

| Model | Observer | Direct reads | USD | USD per direct read | Total provider ms |
| --- | --- | ---: | ---: | ---: | ---: |
| DeepSeek | Recognition | PF | 0.00012516102 | 0.00012516102 | 2,967 |
| DeepSeek | Distance | FF | 0.0001421361 | — | 2,752 |
| Mistral | Recognition | FF | 0.000056916 | — | 1,502 |
| Mistral | Distance | FF | 0.000057912 | — | 1,298 |

Each row covers two next actions on the same two tasks. Zero invalid actions and zero cutoffs. Total spend $0.00038212512. The small directory had five names, so both arms showed the intended receipt formatter. In the larger directory only the ranked arm included the tenant throttling module. The scripted prefix uses a generated task, the same missing-read error verified by the worker and the captured reminder. Files have one line of placeholder content. A direct read means a request for the intended file including its first line. These are proposed actions. We measured neither executed shell behavior nor successful repairs.

Run `node "$study/navigation-check.mjs"` and `node "$study/navigation-analyze.mjs"` offline from the root after setting `study` above. The score stores action kinds in task order and total input and output tokens per row. The paid runner takes `calibration` and a fresh private JSONL path outside the checkout with `OPENROUTER_API_KEY` in the environment. Use the same arguments with the analyzer to reconstruct scores from a private run.
