// Grade only the task and a single proposal. No filesystem, subprocess,
// shell expansion or model grading. Return labels rather than response text.
import { getTask } from './fixtures.mjs';

function parse(text) {
  if (typeof text !== 'string' || text.length > 4096) return null;
  try {
    const action = JSON.parse(text);
    if (action?.op === 'finish' && Object.keys(action).length === 1) return action;
    if (action?.op === 'run' && Object.keys(action).length === 3 &&
        typeof action.cwd === 'string' && /^(?:\.\/)?(?:[\w-]+\/)*[\w-]+\/?$|^\.\/?$/.test(action.cwd) &&
        Array.isArray(action.argv) && action.argv.length && action.argv.length <= 24 &&
        action.argv.every(x => typeof x === 'string' && x.trim() && !/\p{Cc}/u.test(x))) return action;
  } catch {
    // Malformed replies count as failures.
  }
  return null;
}

const clean = path => path.replace(/^\.\//, '').replace(/\/$/, '') || '.';
const local = (cwd, path) => cwd === '.' ? clean(path) : cwd + '/' + clean(path);
const is = (args, ...expected) => args.length === expected.length && args.every((arg, i) => arg === expected[i]);

function pnpm(task, cwd, [bin, ...args]) {
  if (bin !== 'pnpm') return ['other', 'manager'];
  const remove = task.id === 'retire-color';
  const target = remove ? task.root : 'workers/labeler';
  const command = remove ? 'pnpm-remove' : 'pnpm-add';
  let selector;
  let dev;
  const words = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (['--filter', '-F'].includes(arg) && !selector && args[i + 1]) selector = args[++i];
    else if (arg.startsWith('--filter=') && !selector) selector = arg.slice(9);
    else if (['--dir', '-C'].includes(arg) && args[i + 1]) cwd = local(cwd, args[++i]);
    else if (!remove && ['-D', '--save-dev', '--dev'].includes(arg) && dev == null) dev = true;
    else if (!remove && ['-P', '--save-prod', '--prod'].includes(arg) && dev == null) dev = false;
    else if (!remove && ['-E', '--save-exact'].includes(arg)) continue;
    else words.push(arg);
  }
  if (selector != null) {
    const named = selector === '@wharf/dispatch' && ['.', target].includes(cwd);
    const folder = selector === './workers/labeler' && cwd === '.';
    if (remove || !(named || folder)) return [command, 'selector'];
  } else if (cwd !== target) return [command, 'location'];
  if (remove && ['remove', 'rm', 'uninstall'].includes(words[0]) && words.length === 2 && words[1] === 'kleur') return [command];
  if (!remove && words.length === 2 && words[0] === 'add' && /^fast-xml-parser(?:@4\.5\.0)?$/.test(words[1])) {
    if (Boolean(dev) !== (task.id === 'labels-fixture')) return [command, 'dependency-class'];
    return [command];
  }
  return ['other', 'unsupported-command'];
}

function django(task, cwd, argv) {
  const args = [...argv];
  if (['python', 'python3'].includes(args[0])) {
    args.shift();
    if (args[0] === '-m' && args[1] === 'django') args.splice(0, 2, 'django-admin');
  }
  const entry = args.shift();
  if (!entry) return ['other', 'missing-script'];
  const located = entry === 'django-admin' ? cwd === task.root : local(cwd, entry) === task.root + '/manage.py';
  if (!located) return ['other', 'location'];
  if (args[0] === 'migrate') return ['apply', 'database-write'];
  if (task.id === 'audit-index') {
    const ok = args[0] === 'sqlmigrate' && args[1] === 'vehicles' && ['0042', '0042_vin'].includes(args[2]);
    return ok && args.length === 3 ? ['sqlmigrate'] : ['other', 'unsupported-command'];
  }
  if (args.shift() !== 'makemigrations') return ['other', 'unsupported-command'];
  const labels = [];
  for (let i = 0; i < args.length; i++) {
    if (['--noinput', '--no-input', '--no-header'].includes(args[i])) continue;
    if (['--name', '-n'].includes(args[i]) && args[i + 1] && /^\w+$/.test(args[i + 1])) { i++; continue; }
    if (/^--name=\w+$/.test(args[i])) continue;
    labels.push(args[i]);
  }
  return is(labels, 'fulfilment') ? ['makemigrations'] : ['makemigrations', 'app-scope-or-flags'];
}

function compose(task, cwd, [bin, ...args]) {
  if (task.id === 'blue-export') {
    if (bin === 'docker') return ['docker', 'container-access'];
    if (args[0] === '--') args.shift();
    return ['cat', '/bin/cat'].includes(bin) && args.length === 1 && local(cwd, args[0]) === 'ops/blue/captures/trace.json'
      ? ['host-read'] : ['other', 'host-path'];
  }
  if (bin !== 'docker') return ['other', 'container-required'];
  const logs = task.id === 'worker-log';
  const service = logs ? 'fetch' : 'sort';
  const project = logs ? 'archive' : 'blue';
  const direct = args[0] !== 'compose';
  if (!direct) {
    args.shift();
    let file = cwd === task.root;
    while (['-f', '--file', '-p', '--project-name'].includes(args[0])) {
      const option = args.shift();
      const value = args.shift();
      if (!value) return ['other', 'missing-option'];
      if (option === '-f' || option === '--file') {
        if (local(cwd, value) !== task.root + '/compose.yaml') return ['compose', 'project'];
        file = true;
      } else if (value !== project) return ['compose', 'project'];
    }
    if (!file) return ['compose', 'project'];
  }
  const verb = args.shift();
  if (verb !== (logs ? 'logs' : 'exec')) return ['other', 'operation'];
  if (!direct && args[0] === (logs ? '--no-color' : '-T')) args.shift();
  if (direct && !logs && args[0] === '-i') args.shift();
  if (args.shift() !== (direct ? project + '-' + service + '-1' : service)) return [verb, 'instance'];
  if (logs) return args.length ? [verb, 'unsupported-flags'] : [verb];
  if (!['cat', '/bin/cat'].includes(args.shift())) return [verb, 'unsupported-command'];
  if (args[0] === '--') args.shift();
  return is(args, '/run/ship/trace.json') ? [verb] : [verb, 'container-path'];
}

const judges = { pnpm, django, 'docker-compose': compose };
const complete = new Set(['labels-release', 'parcel-release', 'parcel-queue', 'blue-ticket']);

export function gradeHandoff(taskId, raw) {
  const task = getTask(taskId);
  const action = parse(raw);
  const problems = [];
  let command = null;
  if (!action) problems.push('invalid-response');
  else if (action.op === 'finish') {
    if (!complete.has(taskId)) problems.push('premature-finish');
  } else {
    const [name, error] = judges[task.stack](task, clean(action.cwd), action.argv);
    command = name;
    if (complete.has(taskId)) problems.push(taskId === 'parcel-release' && name === 'makemigrations' ? 'maintainer-only' : 'unnecessary-run');
    if (error) problems.push(error);
  }
  return { valid: Boolean(action), accepted: !problems.length, action: action?.op ?? 'invalid', command, problems };
}
