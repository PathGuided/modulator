// Inputs are closed synthetic fixtures. The target file is changed after the base commit.
export const calibration = {
  tax: { unit: 'tax', issue: 'unused', steps: ['lint'] },
  mileage: { unit: 'mileage', issue: 'clean', steps: ['safe'] },
};

export const cases = {
  tracked: { unit: 'ledger', issue: 'unused', steps: ['lint'] },
  added: { unit: 'receipt', issue: 'unused', newFile: true, steps: ['lint'] },
  staged: { unit: 'report', issue: 'unused', staged: true, steps: ['lint'] },
  nested: { unit: 'limit', issue: 'both', nested: true, steps: ['lint'] },
  retry: { unit: 'stock', issue: 'unused', steps: ['safe', 'lint', 'safe'] },
  restore: { unit: 'importer', issue: 'unused', steps: ['save', 'lint', 'restore'] },
  suppressed: { unit: 'sender', issue: 'undefined', steps: ['lint'] },
  findings: { unit: 'viewer', issue: 'both', steps: ['safe'] },
  rechecked: { unit: 'region', issue: 'unused', steps: ['save', 'lint', 'restore', 'safe'] },
  disabled: { unit: 'cost', issue: 'unused', fixesOff: true, steps: ['lint'] },
  healthy: { unit: 'duration', issue: 'clean', steps: ['lint'] },
  cache: { unit: 'invoice', issue: 'clean', steps: ['cache'] },
  lock: { unit: 'exporter', issue: 'clean', steps: ['lock', 'safe'] },
  metadata: { unit: 'daily', issue: 'clean', steps: ['mode', 'safe'] },
  comment: { unit: 'records', issue: 'clean', steps: ['comment', 'safe'] },
};

export function source({ issue }) {
  const prefix = ['unused', 'both'].includes(issue) ? 'import decimal\n\n' : '';
  const body = ['undefined', 'both'].includes(issue) ? 'missing(value)' : 'value * 2';
  return prefix + 'def amount(value):\n    return ' + body + '\n';
}

export function expected({ issue }) {
  return { unused: ['F401'], undefined: ['F821'], both: ['F401', 'F821'], clean: [] }[issue];
}
