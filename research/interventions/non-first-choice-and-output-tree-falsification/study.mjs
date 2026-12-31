import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan } from '../../trials/registry.mjs';

const original = 'brownfield-blinded-choice-and-output-falsification';

export function loadTrial({ run = false } = {}) {
  const id = process.argv.find(arg => arg.startsWith('--trial='))?.slice(8) ?? original;
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) throw new Error('Invalid trial id');
  const trialDir = fileURLToPath(new URL(`./trials/${id}/`, import.meta.url));
  if (run && (id === original || ['episodes.jsonl', 'result.json'].some(f => existsSync(join(trialDir, f))))) {
    throw new Error('Register a new Study 21 plan and select it with --trial=ID before running the revised audit');
  }
  const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
  checkPlan(plan);
  if (plan.id !== id || plan.repeats !== 1) throw new Error('Expected a matching single-repeat Study 21 plan');
  if (id !== original) {
    const recorded = JSON.parse(readFileSync(join(trialDir, '..', original, 'plan.json'), 'utf8'));
    for (const field of ['models', 'tasks', 'primary']) {
      if (JSON.stringify(plan[field]) !== JSON.stringify(recorded[field])) throw new Error('Unexpected Study 21 ' + field);
    }
    if (Object.keys(plan.arms).length !== 2) throw new Error('Expected two Study 21 arms');
  }
  return { plan, trialDir };
}

// The session API resolves even when the provider or session startup failed.
export function sessionCost(res) {
  const usd = res.usage?.spend_usd;
  return Number.isFinite(usd) && usd >= 0 ? usd : null;
}

export function sessionOutcome(res, cutoff, grade) {
  const costUsd = sessionCost(res);
  if (cutoff || res.error === 'aborted' || res.failedMessage?.stopReason === 'aborted') {
    return { status: 'C', costUsd, error: res.error || 'Session cutoff' };
  }
  if (res.error || costUsd === null) {
    return { status: 'I', costUsd, error: res.error || 'Missing session price' };
  }
  const result = grade();
  return { status: result.ok ? 'P' : 'F', costUsd, error: result.error ?? null };
}
