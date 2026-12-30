import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveInsideCheckout } from './observations.mjs';

// Git can still list tracked files below a directory replaced by a symlink.
export function readAuditSource(cwd, rel, maxBytes = 192 * 1024) {
  try {
    const path = join(cwd, rel);
    const st = lstatSync(path);
    if (!st.isFile() || st.size > maxBytes) return null;
    const resolved = resolveInsideCheckout(cwd, path, { literal: true });
    if (!resolved.ok) return null;
    const text = readFileSync(resolved.absPath, 'utf8');
    return text.includes('\u0000') ? null : text;
  } catch {
    return null;
  }
}
