import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const url = process.env.CUE ? pathToFileURL(process.env.CUE) : new URL('../generator-read/cue.mjs', import.meta.url);
assert.equal(createHash('sha256').update(readFileSync(url)).digest('hex'),
  '6d8a7bdd831d8544f9c21c133200cd014b7bdea026be7f61f0af6b4f72e3f008');
const { generatorCue: original } = await import(url);
export const arms = ['stock', 'banner', 'confirmed'];

// Additional veto after the dormant script reversal. Only a conservative
// screen. A called helper or an exception can still prevent a write.
export function generatorCue(cwd, arm) {
  const cue = original(cwd, arm);
  return event => {
    const hint = cue(event);
    if (arm !== 'confirmed' || !hint) return hint;
    const owner = /^\[modulator\] Possible writer of this file: (scripts\/[\w./-]+\.mjs)\.$/.exec(hint)?.[1];
    if (!owner || owner.split('/').some(s => !/^[a-zA-Z0-9_][\w.-]*$/.test(s))) return '';
    try {
      const path = join(realpathSync(cwd), owner);
      const stat = lstatSync(path);
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > 65536 || realpathSync(path) !== path) return '';
      return /\b(?:process\s*(?:\?\.|\.)\s*)?(?:exit|abort|reallyExit)\b/.test(readFileSync(path, 'utf8')) ? '' : hint;
    } catch {
      return '';
    }
  };
}
