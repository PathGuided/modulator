import { createHash } from 'node:crypto';

// A static arm in a timing experiment is insufficient. Require a registered
// contrast, exact common text and a receipt summary for each scored condition.
export function fixedInstructions(plan, result) {
  const { incremental, projectInstructions } = plan;
  if (incremental === undefined) return {};
  const { base, candidate } = incremental ?? {};
  if (!plan.ruleId || plan.design !== 'prospective' || typeof projectInstructions !== 'string' ||
      !projectInstructions.trim() || base !== plan.primary[0] || candidate !== plan.primary[1] ||
      plan.arms[base] !== '' || !plan.arms[candidate]?.trim()) {
    throw Error('Expected a registered rule comparison with fixed AGENTS.md');
  }
  if (result?.scores) {
    const hash = createHash('sha256').update(projectInstructions).digest('hex');
    for (const row of result.scores) {
      if (row.instructionHash !== hash || row.sessionsWithInstructions !== plan.tasks.length * plan.repeats) {
        throw Error('Missing or mismatched AGENTS.md delivery in ' + row.arm);
      }
    }
  }
  return { incremental: { base, candidate }, projectInstructions };
}
