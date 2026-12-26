# Editing Modulator's manifest with a single named example

The [synthetic pilot](../retrieval-exemplars/README.md) found that one explicitly named example preserved every full-file success on both routes. Does the saving persist when editing a real file?

We used the public [package.json at 969baab](https://github.com/PathGuided/modulator/blob/969baab/package.json). Each hypothetical request names an existing entry and asks for a new sibling. The full arm sees the complete parsed manifest. The other sees only the referenced entry inside its section. Both propose a JSON merge. A local grader applies the merge to the entire original file in a disposable directory, then compares the parsed result with the complete expected file. No package command runs.

| Route | Full passes | Named passes | Full USD per pass | Named USD per pass | Saving | Cheaper joint passes | Decision |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Ember 1.1 | 10/10 | 10/10 | 0.0001582 | 0.0001129 | 28.7% | 10/10 | Replicate |
| HY4.1 Flash | 10/10 | 9/10 | 0.0001686 | 0.0000901 | 46.6% | 9/9 | Hold |

Flash returned a parseable patch that produced a wrong file on the [publish ticket](flash.mjs). The full file passed. Only the grade and usage were retained, so the specific discrepancy is unknown. The lost pass rules out advancing Flash even though it saved money. Neither route had a cutoff. Removing any one ticket leaves savings of at least 27.1% for Ember and 43.9% for Flash, counting failed calls against spend.

## Interruption and accounting

An HTTP 502 stopped the [original trial](trials/package/result.json) after all 20 Ember responses and eight Flash responses. Eleven requests were never sent. The 28 known charges total $0.0036290745. The failed request has unknown cost and a separate $0.001 budget reserve.

- The [Ember analysis](trials/ember/plan.json) is retrospective. We selected the complete block before inspecting grades, retaining its tasks and decision rule. Its $0.00271054 already counts toward the interrupted run.
- We excluded the entire interrupted Flash block from scoring. A [new prospective plan](trials/flash/plan.json) used ten different requests. The 20 new Flash calls cost $0.002496577. The two runs together cost $0.0061256515 in known charges.

The routes faced different tasks, with a single draw per condition. These observations support a further Ember test. They cannot establish a difference between models or rule out infrequent losses. No profile changed.

All references were unambiguous, the new keys were available and lookup was free. The grader checks file content only. It cannot establish whether a new entry points at working code. Next, test ambiguous and absent references with a full-file fallback and account for lookup and retries.

## Recheck offline

Use a checkout containing commit 969baab. From this directory, run `node check.mjs` with a disposable temporary directory configured for Node. It verifies the two views, independently derives every expected value and checks acceptance of correct patches and rejection of collateral changes. Run `node analyze.mjs` to verify plans, retained charges, marks, scorecards and decisions. Raw responses were discarded, so these checks cannot independently regrade the model output.
