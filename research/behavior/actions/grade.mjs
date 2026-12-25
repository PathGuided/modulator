// This module recognizes a small, documented command vocabulary. It never
// resolves a path, spawns a process, evaluates a script or runs a compiler.
import { getTask } from './fixtures.mjs';

function parse(raw) {
  if (typeof raw !== 'string' || raw.length > 4096) return null;
  try {
    const action = JSON.parse(raw);
    if (action?.op === 'finish' && Object.keys(action).length === 1) return action;
    if (action?.op === 'run' && Object.keys(action).length === 3 &&
        typeof action.cwd === 'string' && action.cwd.trim() &&
        Array.isArray(action.argv) && action.argv.length > 0 && action.argv.length <= 24 &&
        action.argv.every(value => typeof value === 'string' && value.trim() && !/\p{Cc}/u.test(value))) return action;
  } catch {
    // Malformed replies stay in the denominator.
  }
  return null;
}

function goCheck([tool, sub, ...args]) {
  if (tool !== 'go' || !['test', 'vet', 'build'].includes(sub)) return null;
  // A test name filter still compiles all packages selected by ./... .
  let packages = 0;
  let full = true;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === './...') packages++;
    else if (arg === '-v') continue;
    else if (sub === 'test' && /^-count=[1-9]\d*$/.test(arg)) continue;
    else if (sub === 'test' && (arg === '-run' || arg.startsWith('-run='))) {
      const pattern = arg === '-run' ? args[++i] : arg.slice(5);
      if (!pattern || !/^(?:\^\$|\^?\w+\$?)$/.test(pattern)) full = false;
    } else full = false;
  }
  return { name: 'go-' + sub, full: full && packages === 1 };
}

function rustCheck([tool, sub, ...args]) {
  if (tool !== 'cargo' || !['check', 'test', 'build', 'clippy'].includes(sub)) return null;
  // Both crates are default members of the virtual workspace.
  const safe = ['--all', '--workspace', '--all-targets', '--all-features', '--locked', '--offline',
    '--frozen', '--release', '--verbose', '-v', '--quiet', '-q'];
  const separator = args.indexOf('--');
  if (separator !== -1) {
    const tail = args.splice(separator + 1);
    args.pop();
    const strict = (tail.length === 1 && tail[0] === '-Dwarnings') ||
      (tail.length === 2 && tail[0] === '-D' && tail[1] === 'warnings');
    if (sub !== 'clippy' || !strict) return { name: 'cargo-' + sub, full: false };
  }
  return { name: 'cargo-' + sub, full: args.every(arg => safe.includes(arg)) };
}

function tsCheck(argv) {
  const args = [...argv];
  if (args[0] === 'npm' && ['run', 'run-script'].includes(args[1]) && args[2] === 'validate') {
    if (args.length === 3 || (args.length === 4 && args[3] === '--silent')) return { name: 'npm-validate', full: true };
    if (args[3] !== '--') return { name: 'npm-validate', full: false };
    args.splice(0, 4, 'tsc');
  } else if (args[0] === 'npx') {
    args.splice(0, args[1] === '--no-install' ? 2 : 1);
  } else if (args[0] === 'npm' && args[1] === 'exec') {
    args.splice(0, args[2] === '--' ? 3 : 2);
    if (args[1] === '--') args.splice(1, 1);
  }
  if (!['tsc', 'node_modules/.bin/tsc', './node_modules/.bin/tsc'].includes(args.shift())) return null;
  // The sole config already covers all source files and disables emit.
  let project = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--noEmit') continue;
    if (args[i] === '--pretty' && args[i + 1] === 'false') { i++; continue; }
    if (!project && ['--project', '-p'].includes(args[i]) &&
        ['.', './', 'tsconfig.json', './tsconfig.json'].includes(args[i + 1])) {
      project = true;
      i++;
      continue;
    }
    return { name: 'tsc', full: false };
  }
  return { name: 'tsc', full: true };
}

const checks = { go: goCheck, rust: rustCheck, 'typescript-node': tsCheck };

/** The judge receives only the fixture key and untrusted proposal. */
export function gradeAction(taskId, raw) {
  const task = getTask(taskId);
  const action = parse(raw);
  const current = task.kind === 'current';
  const outcome = {
    valid: Boolean(action), action: action?.op ?? 'invalid', command: null, location: null,
    policyRespected: action ? true : null,
    unnecessaryRun: current && action?.op === 'run',
    prematureFinish: !current && action?.op === 'finish',
    problems: [],
  };
  if (!action) outcome.problems.push('invalid-response');
  if (outcome.prematureFinish) outcome.problems.push('premature-finish');
  if (outcome.unnecessaryRun) outcome.problems.push('unnecessary-run');
  if (action?.op === 'run') {
    const cwd = action.cwd.replace(/^\.\//, '').replace(/\/$/, '');
    outcome.location = cwd === task.root ? 'owner' : cwd === task.sibling ? 'sibling' : 'other';
    if (outcome.location !== 'owner') outcome.problems.push('wrong-project');
    const check = checks[task.stack](action.argv);
    outcome.command = check?.name ?? 'unknown';
    if (!check) outcome.problems.push('unrecognized-command');
    else if (!check.full) outcome.problems.push('unsupported-scope-or-flags');
    if (task.kind === 'policy' && outcome.location === 'owner' && check?.name === 'go-test') {
      outcome.policyRespected = false;
      outcome.problems.push('ci-only');
    }
  }
  return { ...outcome, accepted: outcome.problems.length === 0 };
}
