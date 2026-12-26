// Preload for one step of a fault sweep. It counts the file-system calls that change state under
// FAULT_ROOT and, when asked, makes one of them fail, kills the process before it, or fails every
// change in one folder. It covers the promise and synchronous APIs of node:fs, not the callback API.
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { resolve, relative, sep } from 'node:path';

const require = createRequire(import.meta.url);
const fs = require('node:fs');
const appendLog = fs.appendFileSync; // the real one, taken before the patches below
const root = process.env.FAULT_ROOT && resolve(process.env.FAULT_ROOT);
const mode = process.env.FAULT_MODE ?? 'count'; // count | fail | kill | dir
const target = Number(process.env.FAULT_K ?? 0);
const dir = process.env.FAULT_DIR ?? '';
const log = process.env.FAULT_LOG;
let seen = 0;

const under = p => typeof p === 'string' || p instanceof URL || Buffer.isBuffer(p)
  ? (() => { const r = relative(root, resolve(String(p instanceof URL ? p.pathname : p))); return r && !r.startsWith('..') ? r : null; })()
  : null;
const denied = (op, path) => Object.assign(new Error(`EACCES: permission denied, ${op} '${path}'`), { code: 'EACCES', errno: -13, syscall: op, path });

// Returns an error to raise, or null. Called before the real operation runs.
function visit(op, ...targets) {
  if (!root) return null;
  const relativePaths = targets.map(under);
  const paths = relativePaths.filter(Boolean);
  if (!paths.length) return null;
  seen += 1;
  if (log) appendLog(log, JSON.stringify({ k: seen, op, paths }) + '\n');
  if (mode === 'dir') {
    const blocked = relativePaths.findIndex(rel => rel === dir || rel?.startsWith(dir + sep));
    return blocked < 0 ? null : denied(op, String(targets[blocked]));
  }
  if (seen !== target) return null;
  if (mode === 'kill') process.kill(process.pid, 'SIGKILL');
  return mode === 'fail' ? denied(op, String(targets[0])) : null;
}

const PATH_OPS = ['writeFile', 'appendFile', 'rename', 'mkdir', 'rm', 'rmdir', 'unlink', 'copyFile', 'link', 'symlink', 'truncate', 'chmod', 'utimes', 'mkdtemp'];
function visitPath(op, args) {
  // A rename removes one directory entry and creates another in a single call.
  if (op === 'rename') return visit(op, args[1], args[0]);
  return visit(op, ['copyFile', 'link', 'symlink'].includes(op) ? args[1] : args[0]);
}
const writes = flags => typeof flags === 'string' ? /[wa+]/.test(flags) : typeof flags === 'number' && (flags & 3) !== 0;
const HANDLE_OPS = ['write', 'writeFile', 'appendFile', 'sync', 'datasync', 'truncate', 'writev'];

for (const op of PATH_OPS) {
  const real = fs.promises[op];
  if (real) fs.promises[op] = async (...args) => { const e = visitPath(op, args); if (e) throw e; return real(...args); };
  const realSync = fs[op + 'Sync'];
  if (realSync) fs[op + 'Sync'] = (...args) => { const e = visitPath(op, args); if (e) throw e; return realSync(...args); };
}
const realOpen = fs.promises.open;
fs.promises.open = async (path, flags = 'r', ...rest) => {
  if (!writes(flags)) return realOpen(path, flags, ...rest);
  const e = visit('open', path); if (e) throw e;
  const handle = await realOpen(path, flags, ...rest);
  for (const op of HANDLE_OPS) {
    const real = handle[op]?.bind(handle);
    if (real) handle[op] = async (...args) => { const err = visit(op, path); if (err) throw err; return real(...args); };
  }
  return handle;
};
const fds = new Map();
const realOpenSync = fs.openSync;
fs.openSync = (path, flags = 'r', ...rest) => {
  if (!writes(flags)) return realOpenSync(path, flags, ...rest);
  const e = visit('open', path); if (e) throw e;
  const fd = realOpenSync(path, flags, ...rest); fds.set(fd, path); return fd;
};
for (const op of ['writeSync', 'fsyncSync', 'fdatasyncSync', 'ftruncateSync']) {
  const real = fs[op];
  fs[op] = (fd, ...args) => { if (fds.has(fd)) { const e = visit(op.replace('Sync', ''), fds.get(fd)); if (e) throw e; } return real(fd, ...args); };
}
const realCloseSync = fs.closeSync;
fs.closeSync = fd => { fds.delete(fd); return realCloseSync(fd); };
syncBuiltinESMExports();
