import { evaluateRothermelVerifyGate } from '../../../src/adapters/pi/rothermel-verify.mjs';
import { parse, target } from './service.mjs';

export function refusal(cwd, p, arm) {
  const stock = evaluateRothermelVerifyGate({ cwd,
    editedSinceCheck:new Set(target), allEditedSources:new Set(target),
    lastCheckedContent:new Map(), verifiedTestFiles:new Set(),
  });
  if (!stock || arm === 'stock') return stock;
  // Both fixtures also have an independent import reason. Leave its text intact.
  let n = 0;
  return stock.split('\n').filter(line => {
    const path = target.find(f => line.startsWith('  - SyntaxError in ' + f + ':'));
    if (!path || ++n > 2) return true;
    return !parse(p.edits[path]);
  }).join('\n');
}
