import { spawn, spawnSync } from 'node:child_process';
import { closeSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path';

function isNodeScript(file) {
  if (/\.[cm]?js$/i.test(file)) return true;
  if (extname(file)) return false;
  const fd = openSync(file, 'r');
  try {
    const head = Buffer.alloc(128);
    const count = readSync(fd, head);
    return /^#!.*\bnode\b/i.test(head.toString('utf8', 0, count));
  } finally {
    closeSync(fd);
  }
}

// Both global npm prefixes and local node_modules/.bin shims point to a
// package bin. Use that entry directly so cmd.exe never parses Pi arguments.
function npmPiEntry(shim) {
  if (basename(shim).toLowerCase() !== 'pi.cmd') return null;
  const dir = dirname(shim);
  const modules = basename(dir) === '.bin' ? dirname(dir) : join(dir, 'node_modules');
  const root = join(modules, '@earendil-works', 'pi-coding-agent');
  try {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    const bin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.pi;
    if (pkg.name !== '@earendil-works/pi-coding-agent' || !bin) return null;
    const entry = join(root, bin);
    if (statSync(entry).isFile()) return entry;
  } catch { /* Missing or invalid npm installation. */ }
  return null;
}

export function spawnPi(bin, args, options, platform = process.platform) {
  if (platform !== 'win32') return spawn(bin, args, options);
  const env = options.env ?? process.env;
  const path = env.PATH ?? env.Path ?? '';
  const paths = /[\\/]/.test(bin) ? [resolve(bin)] : path.split(';')
    .map(dir => dir.trim().replace(/^"(.*)"$/, '$1'))
    .filter(isAbsolute)
    .map(dir => join(dir, bin));
  for (const base of paths) {
    const candidates = extname(base) ? [base] : [base + '.exe', base + '.cmd', base + '.mjs', base + '.js', base + '.cjs', base];
    for (const file of candidates) {
      if (!statSync(file, { throwIfNoEntry: false })?.isFile()) continue;
      if (/\.(cmd|bat)$/i.test(file)) {
        const entry = npmPiEntry(file);
        if (!entry) throw new Error('Unsupported Pi batch wrapper. Use a Pi executable or Node script.');
        return spawn(process.execPath, [entry, ...args], options);
      }
      if (isNodeScript(file)) return spawn(process.execPath, [file, ...args], options);
      if (extname(file)) return spawn(file, args, options);
    }
  }
  throw new Error('Pi executable not found. Check the Pi path or install the Pi CLI.');
}

export function stopPi(child) {
  if (!child.pid) return;
  if (process.platform === 'win32') {
    const result = spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', timeout: 5000 });
    if (result.status === 0) return;
  } else {
    try {
      process.kill(-child.pid, 'SIGKILL');
      return;
    } catch { /* The process group may already have exited. */ }
  }
  child.kill('SIGKILL');
}
