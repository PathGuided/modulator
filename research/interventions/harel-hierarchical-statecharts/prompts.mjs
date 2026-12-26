// Prompt builders for the 3 single-call arms of harel-hierarchical-statecharts:
// 1. `direct` (unguided baseline)
// 2. `flat-mealy-enum` (PR #441 1-D Mealy enum + atomic modeCtx disposal active control, primary[0])
// 3. `harel-two-tier-moore` (Harel 1987 two-tier superstate/substate + pure Moore projection, primary[1])

const COMMON_FOOTER = `Requirements:
- Use only standard JavaScript built-ins and the pre-loaded host class (instantiate a fresh host instance inside \`solve(input)\`; do NOT assume an instance variable is pre-created globally, do NOT redeclare the host \`class\`, no external packages, no TypeScript syntax).
- Return plain JSON-serializable values.
- Define top-level \`function solve(input)\` and return ONLY a single fenced \`\`\`js ... \`\`\` block (no prose outside the code block).`;

export function buildPromptForArm(task, arm) {
  if (arm === 'direct') {
    return `${task.spec}\n\n${COMMON_FOOTER}`;
  }

  if (arm === 'flat-mealy-enum') {
    return `${task.spec}

Mealy/Moore Typestate Automaton Architecture Rule:
- Forbid boolean mode flags: represent operational lifecycle state as a SINGLE explicit string enum \`state\` over mutually exclusive named modes (splitting compound phases such as paused-vs-live or deferred-drain-during-barrier into distinct named enum states rather than auxiliary boolean flags).
- Define transitions strictly via an explicit \`(state, event.type)\` Mealy dispatch switch/table that validates legal transitions for the current \`state\` first before mutating state.
- Isolate all mode-specific transient fields and armed timer IDs inside a mode-scoped sub-object \`modeCtx\` that is cancelled/disposed and replaced atomically inside one \`transition(nextState, nextCtx)\` helper so stale fields and stale timers cannot survive across transitions.
- Synchronize Moore host hardware/interlock posture exclusively inside \`transition(nextState, nextCtx)\` as a pure function of \`nextState\` (ordering safe step-down before step-up) so redundant toggles and interlock violations are impossible.

${COMMON_FOOTER}`;
  }

  if (arm === 'harel-two-tier-moore') {
    return `${task.spec}

Harel Two-Tier Hierarchical Statechart & Pure Moore Projection Rule:
- Structure state in two additive Harel tiers (\`|Outer| + |Sub|\`) WITHOUT creating flat Cartesian product enum states (avoid JS reserved keyword \`super\` as an identifier):
  1. \`outerState\`: holds the coarse lifecycle superstate (e.g. offline, active, fault-locked), monotonic session/epoch counter, session-wide periodic timer handle(s) (which remain armed uninterrupted across active sub-mode changes and are cancelled ONLY inside one \`exitActive(nextOuter)\` helper when leaving the active superstate), session fault counters, and any orthogonal deferred superstate-exit boolean flag.
  2. \`subState = { mode, subTid }\`: holds ONLY the mutually exclusive active sub-mode tag and sub-mode-scoped one-shot timer handle, updated via a \`setSubMode(nextMode, nextSubTid)\` helper that cancels \`subState.subTid\` without touching \`outerState\`'s periodic timer.
- Derive all external host hardware/resource interlock flags via a single pure function \`projectOutputs(outerState, subState)\` applied by a \`syncOutputs()\` helper that steps down dependent actuators in reverse prerequisite order before stepping up prerequisites.

${COMMON_FOOTER}`;
  }

  throw new Error(`Unknown arm: ${arm}`);
}
