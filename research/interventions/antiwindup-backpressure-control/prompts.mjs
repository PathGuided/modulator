// Three single-call prompt arms for antiwindup-backpressure-control.
// Tests Karl Johan Åström & Björn Wittenmark (1984) Conditional Integration / Clamping Anti-Windup,
// Otto Schmitt (1938) Dual-Watermark Deadband Hysteresis, and John D.C. Little (1961) L = lambda * W
// Pre-Dispatch Sojourn Deadline Shedding against unguided direct synthesis and generic resilience advice.

export function buildControlPrompt(task, arm) {
  const footer = [
    `Return ONLY one standalone JavaScript code block (\`\`\`js ... \`\`\`) defining \`class ${task.className}\` and any helper functions it calls.`,
    'Do not include usage examples or prose outside the fenced JavaScript block.',
  ].join('\n');

  if (arm === 'direct') {
    return `${task.spec}\n\n${footer}`;
  }

  if (arm === 'resilience-prose-advice') {
    return [
      task.spec,
      'Resilience & stability reminder: Ensure closed-loop stability under downstream stalls, bursty traffic, caller timeouts, and noisy load fluctuations around thresholds—avoid retry storms, overshoot spikes, chattering, and wasted work on expired requests.',
      footer,
    ].join('\n\n');
  }

  if (arm === 'astrom-antiwindup-hysteresis') {
    return [
      task.spec,
      [
        'Implement the controller concisely using the Åström–Schmitt–Little Three-Law Closed-Loop Architecture (avoid over-complicated gain derivations):',
        '1. **Åström Anti-Windup Clamping**: Clamp every accumulator, PI state, and credit balance strictly to `[minBound, maxBound]` on every tick, and freeze integral updates + positive credit minting whenever the downstream is stalled/paused/unreachable or the actuator is already saturated at a bound.',
        '2. **Schmitt Dual-Watermark Hysteresis Latch**: Never compare against a single threshold (even after EWMA smoothing). Use two separate watermarks spanning outside the specified noisy wave band (`hiWatermark` above the band, `loWatermark` below the band) with a 2-tick dwell counter: trip `true` immediately on explicit stall or after 2 ticks `>= hiWatermark`, clear `false` only after 2 ticks `<= loWatermark`, and keep the previous boolean state unchanged inside `(loWatermark, hiWatermark)`.',
        '3. **Little\'s-Law Pre-Dispatch Deadline Shedding**: Before admitting an item or deducting quota/credits, compute `projectedFinishMs` (parallel slots: `nowMs + Math.ceil((inFlight + admittedCount + 1) / Math.max(1, activeSlots)) * serviceMs`; serial FIFO pipe: `nowMs + (queuedLoad + admittedLoad + itemLoad) / drainPerMs`) and skip any item with `projectedFinishMs > deadline` at zero quota/credit cost.',
      ].join('\n'),
      footer,
    ].join('\n\n');
  }

  throw new Error(`Unknown antiwindup-backpressure-control arm: ${arm}`);
}
