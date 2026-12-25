# Which instructions are worth intervening on?

**Make evidence portable, keep authority local and let users choose style.** A coding agent can often show that it ran a relevant check after its last edit. The appropriate command and permission to run it can vary even within one ecosystem.

## What changed in the second pass

The sample has 10,000 distinct project names and 10,000 distinct texts after compact normalization. It includes 301 AGENT.md and 9,699 AGENTS.md files, counting case variants. Of these, 9,618 came from GitHub, 172 from GitLab sites and 210 from package sources. Selection favored variety and shorter files. The numbers describe this sample only.

The first study asked Luna for up to four important changes per file, then reviewed and screened proposals. That favored salient workflow rules. The second study asked for line citations across four overlapping categories without a fixed quota. A separate full-text scan used 12 portable, 27 stack, 10 opinion and 10 project probes. The [method](README.md) explains how to repeat both parts of this second pass.

Luna returned a structurally valid answer for every file after retries. It cited 117,785 category-specific passages across 9,849 projects. The scan matched 86,929 probe and line combinations in 8,985 projects. Requiring the same category in a citation of eight lines or fewer left **21,181 leads across 6,379 projects**. A passage can receive several labels and a line can match multiple probes. These counts do not measure unique rules.

| Category | Projects with a model citation | Projects with a probe match | Projects passing the narrow screen |
| --- | ---: | ---: | ---: |
| Portable engineering | 9,203 | 6,615 | 3,584 |
| Stack | 7,805 | 4,655 | 2,351 |
| Opinion | 7,833 | 3,867 | 1,990 |
| Project | 9,457 | 7,192 | 2,916 |

### What a short list misses

For each phrase, count distinct projects where that literal substring appears, ignoring ASCII case. The middle columns use the first study's retained excerpts and this study's model citations. The last column includes any narrowly matched line containing the phrase, even if a different probe selected it.

| Phrase | Original files | Earlier shortlist | New citations | Narrow screen |
| --- | ---: | ---: | ---: | ---: |
| functional programming | 28 | 1 | 23 | 9 |
| makemigrations | 22 | 5 | 22 | 7 |
| next/dist/docs | 121 | 88 | 118 | 100 |
| go generate | 45 | 14 | 45 | 12 |
| Expo SDK | 18 | 1 | 16 | 10 |
| root cause | 269 | 83 | 247 | 93 |

The new citations make style and tool guidance much easier to find. They also include surrounding text, commands and descriptions that the first study deliberately screened out. These spot checks measure phrase retrieval. They cannot tell us how many genuine rules each method found.

In the broader functional-design probe, 234 projects matched a term, 188 had a same-category citation covering a match and 83 survived the narrow screen. Even that last group requires reading for language, intent and exceptions.

## Read the counterexamples before writing a rule

- **Portable discipline.** Require evidence for the final patch when a task warrants it. A green check before the last edit can be stale. A help command with a zero exit code can produce no evidence at all. The [protocol](https://github.com/PathGuided/modulator/pull/217) deliberately leaves simple tasks alone. Someone must still decide whether a check covers the requirement.
- **Stack context.** The Next.js documentation probe matched 121 projects but only 32 distinct normalized lines. Repeated templates can inflate apparent support. Start with an observable decision such as editing a route, use the owning package to establish context and distinguish a confirmed install from a declared version. Leave a sibling library alone.
- **Opinion.** Some authors express functional programming as a short preference. Others explicitly contrast functions and classes. A JavaScript file gives us a place to deliver a preference. Only the user can tell us which style to prefer.
- **Project authority.** One Django project reserves migration generation for its maintainers. Another says to prompt the user in two places and to run the generator in a troubleshooting section. Inspect the condition and local authority before acting. A Django dependency alone cannot settle that decision.

The screen also misses useful cases. One Expo guide's version check falls inside a nine-line citation. One Go project describes a generator on a line the stack screen retained, while the stronger instruction to avoid editing generated files received three other labels. Inspect wider passages and misses alongside narrow matches. English-heavy probes, correlated templates and model interpretation limit coverage.

## Did the intervention help?

In a small [decision experiment](https://github.com/PathGuided/modulator/pull/216), Luna chose from a short menu five times for each case and condition. Each cell counts compliant first choices out of five. The order was shuffled with seed 42.

| Decision | Without guidance | Upfront | At decision | At decision with gate |
| --- | ---: | ---: | ---: | ---: |
| Refresh a stale TypeScript check | 0 | 5 | 5 | 5 |
| Run all pytest tests | 0 | 5 | 5 | 5 |
| Run only the focused pytest target | 4 | 3 | 5 | 5 |
| **Total out of 15** | **4** | **13** | **15** | **15** |

The two pytest baselines deliberately show identical inputs and score against opposite project policies. Without guidance the agent cannot know which policy applies. The only observed difference between upfront and timed guidance came from two focused-test choices. No gated choice needed a refusal, so these runs provide no evidence of an added benefit from blocking. The 60 calls used 14,494 reported tokens. No code was edited or tested by the chooser.

The next useful test is a held-out coding task with a long delay between instructions and action. Score the resulting patch, observed checks, false interruptions and cost. Keep the project policy fixed across conditions and include a task where no intervention is warranted.
