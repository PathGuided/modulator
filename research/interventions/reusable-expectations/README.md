# Judge proposed outputs once across revisions

When an agent edits a function, it can change the implementation while leaving the contract and tests alone. [Separate reviews](../test-recognition/README.md) can stall or disagree about what the contract requires. Can the host keep a fixed reference while the implementation changes?

## Intervention

Borrow the idea of a fixed reference from repeated measurement. For six proposed input and output examples, the model sees the contract and the guesses with no implementation evidence. It returns six bits indicating which outputs it believes are correct. The host executes each input on both revisions and reports the first accepted guess that disagrees, or 0 if none do. The host cannot use the answer key to select the witness.

The control runs the same examples and requests a fresh judgment on each revision, showing only disagreements. A pair passes only if the reviewer clears the correct version and identifies a genuine counterexample on the faulty version. A cutoff or malformed answer fails the pair. Each study also checks the six guesses individually. A correct pair can hide a bad reference.

## Synthetic screens

Each cell shows complete pairs out of ten for direct review → reuse, followed by the change in billed model cost per correct pair. Exact counts require all six bits on a single contract.

| Route | [Three valid guesses](trials/twins/result.json) | Exact | [Two to four valid guesses](trials/varied/result.json) | Exact |
| --- | ---: | ---: | ---: | ---: |
| Ember 1.1 | 10 → 10, −51% | 10 | 10 → 10, −58% | 10 |
| HY4.1 Flash | 9 → 10, −55% | 10 | 3 → 9, −86% | 9 |
| DeepSeek V4.1 Flash 1214 | 10 → 10, −36% | 10 | 10 → 10, −54% | 10 |
| Mistral 5 Nano | 6 → 8, −71% | 8 | 5 → 10, −84% | 10 |

Ember, HY and DeepSeek cleared both [initial](trials/twins/plan.json) and [replication](trials/varied/plan.json) criteria. HY’s direct control hit the cap seven times in the replication, compared with one cutoff under reuse. Nano caught every first-screen fault with reuse but falsely accused two clean implementations. A cheaper correct pair alone would have missed that risk.

## Historical fixes

The [third screen](trials/history/plan.json) uses six behaviors across five fixes. Each case compares a fixed revision with its parent. The candidate predictions and short contracts were written for the experiment. The implementation outputs come from pinned code.

- [Command parsing](history/commands.mjs) checks equivalence of pytest invocations and recognition of Windows launchers.
- [Verdict parsing](history/review.mjs) checks Pi and DSH replies with draft delimiters. Both adapters changed in the same commit.
- [Configuration and module parsing](history/config.mjs) checks Ruff auto-fix settings and client modules with server imports.

| Route | Direct pairs | Reused pairs | Exact references | USD per correct pair, direct → reuse | Change |
| --- | ---: | ---: | ---: | ---: | ---: |
| Ember | 6/6 | 6/6 | 6/6 | .0002563 → .0000998 | −61% |
| HY | 3/6 | 5/6 | 5/6 | .0005153 → .0001703 | −67% |
| DeepSeek | 6/6 | 6/6 | 6/6 | .0001500 → .0000747 | −50% |
| Nano | 4/6 | 6/6 | 5/6 | .0001863 → .0000388 | −79% |

**Advance Ember and DeepSeek to further testing.** The [historical scorecard](trials/history/result.json) required six correct pairs, six exact references and at least 25% lower cost per correct pair. HY ran out of tokens judging DSH. Nano reported `010100` on the client module case instead of `010111`. It caught the historical defect but discarded two valid tests. A later defect confined to either of those inputs could escape.

## When reuse can fail

In a [post-run sensitivity check](check.mjs), flip one bit of an otherwise perfect reference. Across all 156 single-bit flips on 26 contracts, 57 mistakes stayed invisible to pair grading and 17 spoiled both decisions. This enumeration measures possible consequences. It does not estimate how often a model makes those errors.

The model sees different evidence and has a different response budget under reuse. It gets one 1,536-token allowance instead of two 1,024-token allowances. The result measures that whole intervention. These are small, selected tasks with a known witness in every menu and a single sample per condition. Pricing covers model calls only. The first synthetic set reuses the order experiment’s contracts, with independent requests. No profiles changed.

Next, generate proposals from real tests before seeing a later revision. Measure proposal and execution costs, discard the reference whenever the contract, inputs or proposed outputs change, and audit a random sample of agreements against an independent source. Keep incorrect cached expectations separate from implementation defects.

## Reproduction

From the repository root, run `node research/interventions/reusable-expectations/replay.mjs` to reconcile assignments, normalized answers, provider charges and decisions. Run `node research/interventions/reusable-expectations/check.mjs` for the error analysis. With full Git history available, run each of the three scripts linked above with Node to verify all 72 historical observations against the pinned source. Importing the fixtures alone requires no Git access or model calls.
