# Research, Trials, and Case Studies

Much of the industry focuses on making individual models more intelligent. PathGuided's research asks a complementary question:

**How much additional capability and reliability can we obtain from an existing model by scientifically designing the conditions under which it works?**

We compare the same decisions with and without an intervention, count regressions alongside gains, and measure token and dollar cost. The test of an intervention is whether it helps a model deliver better work on unfamiliar tasks under independent grading.

> **Support our research:** Our intervention catalog, trial runners, rule packs, and evaluation findings—including null results and regressions—are published openly. Support ongoing model evaluations and open benchmarks at **[pathguided.com/support](https://pathguided.com/support)**.

---

## Where to Start in `research/`

| Path | What it covers |
| --- | --- |
| **[`interventions/`](interventions/README.md)** | Proposed interventions, observed failure evidence, hypothesized mechanisms, predicted harms, and per-idea `trials/` folders. |
| **[`trials/`](trials/README.md)** | Common trial protocol, offline registry (`node research/trials/registry.mjs`), [AGENTS.md trial history](trials/agents.md), [per-model profiles](trials/model-profiles.md), [stack effects](trials/stack-effects.md), [stack replications](trials/stack-replications.md), and [micro-randomized reminder trials](trials/micro-randomized.md). |
| **[`behavior/`](behavior/README.md)** | [Mining behavioral guidance from 10,000 projects](behavior/README.md), tracing proposed rules to source lines, separating project preferences from testable hazards, and [decision verification experiments](behavior/verification/findings.md). |
| **[`docs/evaluation/`](../docs/evaluation/README.md)** | Pre-registered evaluation designs, [blind holdout contract](../docs/evaluation/grader-and-holdout-contract.md), [timing & frontier protocol](../docs/evaluation/timing-and-frontier-protocol.md), and [pinned OpenRouter testing providers](../docs/current-pinned-providers.md). |

---

## Studies, Replications, and Benchmarks

### Exception wording and per-model validation

A reminder that prevents one mistake can cause another, and models respond differently to the same text:

- **`uv` lockfile exceptions across 24 projects:** An early `uv` reminder helped Ember 1.1 stop on stale locks, but sometimes blocked approved updates. In a [24-project follow-up](trials/stack-replications.md#test-of-the-exception-wording) that deliberately included 15 projects needing an exception, spelling out when to allow exceptions took Ember 1.1 from **14 to 24** passes (and HY4.1 Flash from **23 to 24** once a reply that hit the output token limit completed).
- **Project instructions vs. decision-time reminders:** The [AGENTS.md intervention history](trials/agents.md) connects repository instruction topics to controlled trials by model, and the [256-session Pi study](interventions/uv-environment/host/README.md) compares identical advice in a project file vs. at the moment of decision.
- **Separate promotion per model:** We [assess each model separately](trials/model-profiles.md) and require independent validation before a set of reminders becomes an opt-in runtime profile.

### Workhorses 28-scenario study and timing isolation

In PathGuided's 28-scenario [Workhorses research study](https://pathguided.com/reports/workhorses) across TypeScript, Node.js, Elixir, and Rust, combining runtime guards with isolated verification raised coding pass rates across low-cost workhorse models by an average of **18.5 percentage points** without weight training.

Whether *pure fixed-text trigger timing alone* outperforms placing the exact same static reminder in `AGENTS.md` at Turn 0 remains an open question—the pre-registered [timing and frontier protocol](../docs/evaluation/timing-and-frontier-protocol.md) isolates fixed-text timing separately from live runtime facts (`edit-mismatch`, compiler state) and isolated review (`fresh-self-review`).

### PostgreSQL 17 system-versioned temporal tables (`examples/pg17-sysver/`)

[`examples/pg17-sysver/`](../examples/pg17-sysver/README.md) archives a reproducible historical v0.1 run (`n=1`, `deepseek/deepseek-flash`, `--thinking max`) implementing SQL:2011 system-versioned temporal tables across ~1.7M lines of PostgreSQL 17.12 C, graded by an external 28-check `--enable-cassert` suite:

- **Stock Pi** scored **26/28** (`$1.82`) after hitting a 45.0-minute cutoff on turn 368 (`exit 143`) with 9 verified defects (2 grader failures—a TOAST update error and a `LATERAL` outer-column reference failure—plus 7 confirmed via `psql` in post-hoc review, including writable history through an auto-updatable view).
- **Profiled Build -> Review -> Repair** scored **28/28** (`$2.67`) in 78.6 minutes (49.5 minutes for Build alone).
- **Scope limit:** Because this single-attempt archive had unequal time budgets and stages, it demonstrates concrete C defect catches and deterministic offline replay rather than an isolated causal estimate of guidance.
- **Artifacts:** [Interactive report](https://pathguided.github.io/modulator/pg17-sysver/) · [Release `proof-pg17-sysver-v1` transcripts](https://github.com/PathGuided/modulator/releases/tag/proof-pg17-sysver-v1) · `$0` v2 engine replay via `node scripts/pg17-replay.mjs` ([replay analysis](../docs/replay/pg17-v2-replay.md)).
