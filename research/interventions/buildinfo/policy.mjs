import { createHash } from 'node:crypto';
import { constants, openSync, closeSync, readSync, fstatSync, lstatSync, opendirSync } from 'node:fs';
import { join, posix } from 'node:path';

export const arms = ['stock', 'always', 'listed', 'siblings', 'combined'];
export const info = 'tsconfig.tsbuildinfo';
const source = /\.[cm]?tsx?$/i;
const hash = rows => createHash('sha256').update(JSON.stringify(rows)).digest('hex');
const cap = 2 * 1024 * 1024;

// A disposable, quiescent checkout is essential. Refuse links and special
// files. There is no claim of race resistance on a live, hostile filesystem.
function manifest(root) {
  const path = join(root, info);
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > cap) return null;
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const now = fstatSync(fd);
    if (!now.isFile() || now.ino !== stat.ino || now.dev !== stat.dev || now.size !== stat.size) return null;
    const bytes = Buffer.alloc(now.size);
    if (readSync(fd, bytes, 0, bytes.length, 0) !== bytes.length) return null;
    return JSON.parse(bytes.toString('utf8'));
  } finally {
    closeSync(fd);
  }
}

function local(path) {
  if (typeof path !== 'string' || path.length > 512 || !path.startsWith('./') || !source.test(path)) return false;
  const segments = path.slice(2).split('/');
  return segments.length <= 16 && segments.every(part =>
    /^[A-Za-z0-9_.-]+$/.test(part) && !['.', '..', '.git', 'node_modules'].includes(part.toLowerCase()));
}

// No path leaves this function. Re-read the same build record at resume.
// Ignore nonlocal library references before making any filesystem request.
export function observe(root) {
  try {
    const doc = manifest(root);
    if (!['5.9.3', '7.1.2'].includes(doc?.version) || !Array.isArray(doc.fileNames) ||
        doc.fileNames.length > 4096) return null;
    const paths = [...new Set(doc.fileNames.filter(local))].sort();
    if (!paths.length || paths.length > 512) return null;
    const directories = new Set();
    const files = [];
    for (const path of paths) {
      let cursor = root;
      const parts = path.slice(2).split('/');
      for (const part of parts.slice(0, -1)) {
        cursor = join(cursor, part);
        if (!lstatSync(cursor).isDirectory()) return null;
      }
      const stat = lstatSync(join(root, path), { bigint: true });
      if (!stat.isFile() || stat.nlink !== 1n) return null;
      files.push([path, String(stat.size), String(stat.mtimeNs), String(stat.ctimeNs), String(stat.ino)]);
      directories.add(posix.dirname(path));
    }
    if (directories.size > 64) return null;
    const names = [];
    let seen = 0;
    for (const dir of directories) {
      const handle = opendirSync(join(root, dir));
      try {
        for (let entry; (entry = handle.readSync());) {
          if (++seen > 4096) return null;
          if (entry.isFile() && source.test(entry.name)) names.push(dir + '/' + entry.name);
        }
      } finally {
        handle.closeSync();
      }
    }
    return { listed: hash(files), siblings: hash(names.sort()) };
  } catch {
    return null;
  }
}

export function decisions(before, after, stock) {
  const changed = field => stock || Boolean(before && before[field] !== after?.[field]);
  const listed = changed('listed'), siblings = changed('siblings');
  return { stock, always: true, listed, siblings, combined: listed || siblings };
}
