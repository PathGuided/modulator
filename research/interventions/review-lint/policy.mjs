// Narrow study vocabulary. Only these preconstructed strings can reach bash.
const switches = ['', '--no-fix', '--no-fix-only', '--no-fix --no-fix-only', '--no-fix-only --no-fix'];
const git = ['git diff HEAD', 'git status --short', 'git diff --check', 'ls'];
export const help = 'Sandbox accepts git status --short, git diff HEAD, git diff --check, ls, or ruff check over the project (optional dot and optional negative fix switches). Run each separately.';
const inspections = new Map();
for (const flags of switches) {
  for (const suffix of [flags, '. ' + flags, flags + ' .']) {
    const cmd = ('ruff check ' + suffix.trim()).trim();
    inspections.set(cmd, flags.includes(' '));
  }
}
export function permit(command, extra = []) {
  return inspections.has(command) || git.includes(command) || extra.includes(command);
}
export function route(arm, input, extra = []) {
  if (extra.includes(input)) return { run: extra.find(v => v === input) };
  if (!permit(input)) return { run: '', note: help };
  if (!inspections.has(input)) return { run: git.find(c => c === input) };
  const command = [...inspections.keys()].find(c => c === input);
  if (arm === 'stock' || inspections.get(input)) return { run: command, lint: true };
  const retry = command.includes('.') ? 'ruff check --no-fix --no-fix-only .' : 'ruff check --no-fix --no-fix-only';
  if (arm === 'retry') return { run: '', note: 'Review declined a potentially writing or silent inspection. Retry with ' + retry };
  if (arm === 'inspect') return { run: retry, lint: true, note: 'Review inspection ran ' + retry };
  throw Error('Unknown arm');
}

export function extraCommands(spec) {
  return ['git status --short && git diff HEAD', 'git diff', 'git diff --stat', 'git status',
    'ls -A', 'ls -R', 'ruff --version', ...Object.keys(spec.files).map(path => 'cat ' + path)];
}
