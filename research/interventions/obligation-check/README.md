# Does a permitted change finish the job?

A release manual requires an introduction and installation instructions. A preview and tips are optional. Draft and archive pages are forbidden. A selection containing only the introduction and tips respects the permissions and meets a two-page minimum. It leaves out installation.

This [offline pilot](trials/subsets/plan.json) compares that permission check with a count and an explicit list of required entries. Unlike the [shard migration study](../conservation-checks/README.md), the correct output can have several sizes. Four fresh tickets cover manual pages, bundle contents, checks and export formats. Each has six possible entries. We enumerated all 64 subsets per ticket and graded against separately listed valid outputs.

## Results

Of 256 selections, 18 were valid, 62 were permitted but incomplete and 176 included forbidden items. All four checks rejected every selection with forbidden items.

| Check | Incomplete accepted out of 62 | Valid rejected out of 18 |
| --- | ---: | ---: |
| Permit listed items | 62 | 0 |
| Also require a minimum count | 35 | 0 |
| Also require every named obligation | 0 | 0 |
| Named obligations with one required and one optional item swapped | 9 | 9 |

The mistaken inventory kept exactly the same allowed names and required count. On the manual it promoted the preview and demoted the introduction. It accepted preview plus installation and rejected introduction plus installation. A verifier can be internally consistent while checking the wrong request.

We also simulated losing each required entry in turn after a valid proposal. Checking only the proposal missed all 38 losses. Checking the resulting selection caught all 38. These are in-memory omissions, with some final selections reached by multiple paths. No actual filesystem failures were observed.

## Decision

**Advance to testing how to obtain a reliable inventory.** Derive required names from change requests independently of the proposed patch, then compare accepted results with held-out artifact checks. The current [results](trials/subsets/result.json) establish set membership behavior under hand-supplied requirements. They say nothing about whether an agent can identify those requirements, whether a selected item has correct contents or how often these faults occur.

Run `node subsets.mjs --check` in this directory to replay the [enumeration](subsets.mjs) and compare it with the recorded scorecard. No model calls or runtime changes.
