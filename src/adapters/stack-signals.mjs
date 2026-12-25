// A hint is eligible only in its owning project. Keep the adapter's source
// reads bounded and local. Record tags, never source text, in signal facts.
import { closeSync, lstatSync, openSync, readSync } from 'node:fs';
import { join, posix } from 'node:path';
import { readSmallFileInsideCheckout, resolveInsideCheckout } from './pi/observations.mjs';
import { languageChecks } from './language-signals.mjs';
import { stackDependencies } from './framework-context.mjs';

const SKIP = new Set([
  '.git', 'node_modules', 'vendor', 'deps', '_build', 'dist', '.next', '.expo',
  'test', 'tests', '__tests__', 'fixtures', '__fixtures__', 'examples',
]);

// The first marker wins even when it cannot be read. A malformed or linked
// manifest must never let a nested project inherit an ancestor's tools.
function nearest(root, path, names) {
  for (let dir = posix.dirname(path); ; dir = posix.dirname(dir)) {
    for (const name of names) {
      const file = posix.join(dir, name);
      const stat = lstatSync(join(root, file), { throwIfNoEntry: false });
      if (!stat) continue;
      if (!stat.isFile()) return null;
      const data = readSmallFileInsideCheckout(root, file);
      if (!data) return null;
      return { name, dir, text: data.text, relative: posix.relative(dir, path) };
    }
    if (dir === '.') return null;
  }
}

// Generated bindings can be many megabytes. Stop at the last complete
// comment line in a bounded prefix rather than reading the whole file.
function header(path) {
  if (!lstatSync(path).isFile()) return '';
  const fd = openSync(path, 'r');
  try {
    const bytes = Buffer.alloc(16 * 1024);
    const size = readSync(fd, bytes, 0, bytes.length, 0);
    return bytes.toString('utf8', 0, size).replace(/^\uFEFF/, '');
  } finally {
    closeSync(fd);
  }
}

function generatedGo({ owner, absPath }) {
  const mod = owner('go.mod');
  if (!mod || !/^\s*module[ \t]+\S/m.test(mod.text)) return 'missing owning Go module';
  // Only a standard marker in the leading comment region counts. In
  // particular, a string literal embedded in a generator is not evidence.
  const start = header(absPath);
  const comments = /\s+|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//gy;
  for (const match of start.matchAll(comments)) {
    if ((match.index === 0 || start[match.index - 1] === '\n') &&
        /^\/\/ Code generated .* DO NOT EDIT\.$/.test(match[0]) &&
        /[\r\n]/.test(start[match.index + match[0].length])) return true;
  }
  return 'no generated header';
}

function prismaClient({ owner, source }) {
  const pkg = owner('package.json');
  if (!pkg) return 'missing owning package';
  const deps = stackDependencies(pkg.text);
  if (!deps.prisma && !deps['@prisma/client']) return 'no Prisma dependency in this package';
  if (!/^(?:prisma\/)?schema\.prisma$/.test(pkg.relative)) return 'outside default schema locations';
  const schema = source().replace(/\/\/[^\n]*/g, '');
  const generators = schema.matchAll(/^\s*generator\s+\w+\s*\{([^{}]*)\}/gm);
  for (const [, body] of generators) {
    if (/(?:^|\n)\s*provider\s*=\s*"prisma-client(?:-js)?"\s*(?:\n|$)/.test(body)) return true;
  }
  return 'no Prisma client generator';
}

const checks = [
  ...languageChecks,
  { signal: 'go-generate', path: /\.go$/, tools: ['read', 'edit', 'write'], check: generatedGo },
  { signal: 'prisma-client', path: /\.prisma$/, tools: ['edit', 'write'], check: prismaClient },
];

export function inspectStackFile(root, file, tool, enabled = () => true, input) {
  const applicable = checks.filter(c => enabled(c.signal));
  if (!applicable.length) return [];
  const { ok, relPath, absPath } = resolveInsideCheckout(root, file);
  const parts = ok ? relPath.split('/') : [];
  const skipped = !ok || parts.length > 32 || parts.some(part => SKIP.has(part)) ||
    /(?:_test|\.spec|\.test|\.d)\.[^.]+$/.test(relPath);
  const owners = new Map();
  let content;
  const context = {
    root,
    input,
    path: relPath,
    absPath,
    tool,
    owner(...names) {
      const key = names.join('/');
      if (!owners.has(key)) owners.set(key, nearest(root, relPath, names));
      return owners.get(key);
    },
    source() {
      content ??= readSmallFileInsideCheckout(root, relPath)?.text ?? '';
      return content;
    },
  };
  return applicable.map(({ signal, path, tools, check }) => {
    if (skipped || !path.test(relPath)) return { signal, matched: false, reason: 'outside source scope' };
    if (!tools.includes(tool)) return { signal, matched: false, reason: 'different operation' };
    try {
      const result = check(context);
      return { signal, matched: result === true, reason: result === true ? 'matched' : result };
    } catch {
      return { signal, matched: false, reason: 'unavailable project evidence' };
    }
  });
}

export function stackFileFacts(engine, root, role, tool, path, input) {
  if (role !== 'build' || !path || !['read', 'edit', 'write'].includes(tool) ||
      !engine.usesDetector?.('stack_signal')) return {};
  const checks = inspectStackFile(root, path, tool, signal => engine.usesDetector('stack_signal', { signal }), input);
  return signalFacts(checks);
}

export function signalFacts(checks) {
  const signals = checks.filter(c => c.matched).map(c => c.signal);
  return signals.length ? { stack_signals: signals } : {};
}
