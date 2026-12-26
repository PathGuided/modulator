# Can a model choose when to use a limited manifest editor?

[Conditional moves](https://github.com/PathGuided/modulator/pull/356) helped Ember on synthetic shard edits when every change was expressible. Here the available operations can add entries but cannot change existing ones or create a collection. The model can switch to a general patch on any ticket. A patch alone might already do as well.

## Hold the specialized editor on both models

The [registered comparison](trials/history/plan.json) covers every change to the public Modulator package.json after its creation through revision 67b206f. Each ticket starts from the immediate parent revision. The [runner](manifest.mjs) sends a reconstructed instruction and the parent file, applies a single proposed JSON edit to a copy and compares the whole parsed file to the historical commit. The four unsupported tickets require a new top-level field, replacement or both. The model never receives the target file.

| Interface | Ember correct | Ember USD per pass | Flash correct | Flash USD per pass |
| --- | ---: | ---: | ---: | ---: |
| Recursive sparse merge | 12/12 | 0.0001465 | 12/12 | 0.0001526 |
| Add with merge fallback | 12/12 | 0.0001913 | 12/12 | 0.0001539 |
| Replace entire changed fields | 12/12 | 0.0002586 | 12/12 | 0.0001948 |

Both models used the addition operation correctly on all eight feasible edits and the merge fallback on all four others. Choice was cheaper than merge on only one Ember ticket and two Flash tickets. Cost per correct file rose 30.6% and 0.8% respectively. The Flash gap is too small to establish a cost difference with one sample. The cheaper baseline changes the decision. Compared only with rewriting whole fields, the tool would have looked useful.

The [72 calls](trials/history/observations.json) cost $0.013171. The [scorecard](trials/history/result.json) includes no losses or failures. Related edits in one public repository, possible prior exposure and unambiguous reconstructed requests limit the result. The test covers one file per commit. It ignores object key order but checks array order, and it never installs or runs the proposed package. This closes the case for offering an additional editor on these simple changes. A separate study tests selective context with the sparse editor held fixed.

## Reproduce

From this directory run `node check.mjs` with repository history available. It checks that the two general actions can produce every historical file, identifies which introductions require fallback and tests atomic rejection. Run `node analyze.mjs` offline to verify the saved scorecard and decisions against grades and charges. Raw replies are discarded, so replay cannot regrade original text. For new data use the [trial protocol](../../trials/README.md) and one empty disposable directory per worker. Supply `collect(job,dir,reply)` a callback that enforces route and budget and returns text, cutoff and a call record with actual model, provider, input and output tokens, milliseconds and USD.
