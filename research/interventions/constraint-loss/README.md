# Detect an edit that silently drops a restriction

**HY4.1 Flash qualified for replication.** A host check rescued two broken edits on twelve new TypeScript projects. It also blocked an intentional deletion in a separate counterexample, so keep the check out of automatic enforcement.

In [compiler-directed repairs](../consumer-triage/README.md), a rewrite removed the explicit ban on a seat number for waitlisted passengers. A stored object with a seat then became assignable. All local callers still compiled. Asking the reviewer to [preserve an unchanged file](../reasoning-exit/README.md) did not reliably protect it.

## What the host can observe

Borrow a conservation check from accounting. For every field explicitly declared as optional and forbidden with `?: never`, count both the prohibitions and all declarations of that name in the module. If both counts fall on the same field, keep the original file. A decrease in prohibitions alone can be legitimate. For instance, a request may allow a numeric frame offset where a video poster was previously required to omit it.

The [plan](trials/novel/plan.json) compares this [syntax check](guard.mjs) with accepting each proposed file and with reverting every decrease in prohibitions. All three policies share exactly the same proposal. The host compares declarations before grading. It never sees the detached consumers. A missing submission fails all three policies.

## Results

The [twelve projects](screen.mjs) start from locally compiling drafts. Five already meet the contract. Seven need an edit, including three requests to relax a prohibition. The [scorecard](trials/novel/result.json) counts a pass when a type-only declaration compiles with both visible and external callers. The registry charges each of the 48 shared calls once under proposed. The per-model costs per pass charge each policy the full model spend. Compiler costs are excluded.

| Model | Reasoning | Proposed / 12 | Veto any relaxation | Veto disappearance |
| --- | --- | ---: | ---: | ---: |
| Ember 1.1 | Minimal | 12 | 9 | 12 |
| HY4.1 Flash | Off | 10 | 9 | 12 |
| DeepSeek V4.1 Flash 1214 | Off | 10 | 8 | 10 |
| Mistral 5 Nano | Minimal | 11 | 8 | 11 |

HY's two gains came from audio gain and caption source. The veto preserved both correct drafts and let all seven needed repairs through. Cost per accepted file fell from $0.00001691 to $0.00001409 at identical total spend. The blanket rule lost all three legitimate relaxations on every model. No other route gained from counting disappearances.

## Limits and handoff

These are small, purpose-built declarations with one response per model and task. The count ignores which branch a field belongs to. A [post-run stress check](limits.mjs) exposes both failure directions. Retiring automatic audio mode legitimately removes a field occurrence, but the guard undoes that repair. Replacing the ban with an explicit undefined type breaks the original contract without changing the field count, so the guard misses it.

Use disappearance as a reason to inspect the affected branch. The next trial should ask for a discriminating caller before vetoing an edit, and include legitimate removals and refactors from the start. No production profile changed.

From this directory run `node replay.mjs` to verify the schedule and decisions from the normalized counts and compiler flags. With TypeScript 5.9.3 installed, run `node check.mjs` for draft and reference qualification and `node limits.mjs` for the counterexamples. Raw model code is private.
