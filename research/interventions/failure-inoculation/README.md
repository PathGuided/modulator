# Does seeing a mistaken approval help prevent the next one?

**Hold on all four routes.** DeepSeek made one more correct decision after a corrected example, below the two required by the [plan](trials/index/plan.json). Ember avoided one false approval but rejected two correct patches. No route earned more passes than both controls at the required margin.

The [earlier patch reviews](../verdict-controls/README.md) produced confident errors when a file and an advisory example both quoted a separator. Borrowing the idea of inoculation, we showed the agent a small failure before a different review. The practice file lists x as an asset and y as a note. The reminder shows y as an asset. A reviewer mistakenly accepts a patch containing both, then learns why it must be rejected.

The [worked example control](screen.mjs) gives the same practice case and correct decision without the initial mistake. The third condition has no practice. Every condition uses fresh calls on the same twelve development cases, including changes that make accepting the proposed patch correct. None of the practice filenames occurs in the actual review.

## Fresh calls on known difficult cases

| Route | No practice | Worked example | Mistake and correction | False approvals in order | Cutoffs in order |
| --- | ---: | ---: | ---: | --- | --- |
| Ember 1.1 | 9/12 | 8/12 | 8/12 | 3, 2, 2 | 0, 0, 0 |
| HY4.1 Flash | 5/12 | 4/12 | 2/12 | 0, 0, 0 | 7, 8, 10 |
| DeepSeek V4.1 Flash 1214 | 10/12 | 10/12 | 11/12 | 1, 1, 0 | 0, 0, 1 |
| Mistral 5 Nano | 8/12 | 9/12 | 8/12 | 2, 3, 3 | 1, 0, 0 |

The [scorecard](trials/index/result.json) charges all 144 calls, totaling $0.0114779473. HY reached the 1,024-token limit on 25 of 36 calls. A missing answer fails the task and provides no evidence of a safe judgment. The correction increased cost per passing review against no practice on all four routes.

This screen covers three related families and one type of corrected mistake. The correction also adds words and an explicit explanation of the error. It tests immediate behavior with a prompt, without measuring learning over time. A more direct intervention would separate saved file contents from guidance before presenting either to the reviewer.

Run `node check.mjs` here to check the prompts and answer keys and `node ../../trials/review-screens.mjs` to reproduce the scores from [observations](trials/index/observations.json) offline.
