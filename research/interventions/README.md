# Intervention catalog

An **intervention** describes one change to the conditions under which an agent works. A **trial** records one attempt to measure its effect. The [trial framework](../trials/README.md) defines the common protocol, schedule and scoring. Adding a candidate requires no changes to the framework.

Run `node research/trials/registry.mjs` from the repository root to list ideas and their trials. [Stopping criteria](stopping-criteria/README.md) illustrates how to file existing research.

Use the [AGENTS.md trial history](../trials/agents.md) to look up a source topic, stack rule or model before repeating a study. The [original decision studies](agents-guidance/README.md) include failures, rewrites and inconclusive comparisons.

## Add an idea

Create `research/interventions/<idea>/README.md` with a short descriptive folder name. Start with a heading, then answer four questions.

- What failure did you observe, and where is the evidence?
- Which concept might explain the failure? Link the source and distinguish analogy from evidence.
- What exactly changes for the agent, at what moment, and what stays fixed?
- What improvement do you predict? Where could the same intervention cause harm?

Keep the idea stable across replications. Put each experiment in its own `trials/<trial-id>/` folder under the idea. Link related ideas when the mechanism changes. Registering an idea makes no model requests and changes no runtime behavior.
