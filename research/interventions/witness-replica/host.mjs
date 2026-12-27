// Import the reviewed implementation unchanged except for module URLs.
// The two frozen sources can come from the checkout after landing, or PR history.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const revision = 'f0be62b660bb6c0a8e416aad76c83a2553c87f00';
const root = new URL('../../../', import.meta.url);
const url = source => 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
function pinned(name, hash) {
  const path = 'research/interventions/witness-inputs/' + name + '.mjs';
  const file = new URL(path, root);
  const matches = text => createHash('sha256').update(text).digest('hex') === hash;
  if (existsSync(file)) {
    const text = readFileSync(file, 'utf8');
    if (matches(text)) return text;
  }
  const text = execFileSync('git', ['show', revision + ':' + path], {cwd:fileURLToPath(root), encoding:'utf8'});
  assert(matches(text));
  return text;
}
const project = pinned('project', '32ddf129f617112f665def1aace0c53cc125ad385fd62f73ca26f3f976adf135')
  .replace('../../../src/adapters/pi/observations.mjs', new URL('src/adapters/pi/observations.mjs',root).href);
const host = pinned('host', '95f25751b70c202500896cce9e1402283f2b10b0e5a493ea529fad4acc631021')
  .replace("new URL('../../../', import.meta.url)", 'new URL(' + JSON.stringify(root.href) + ')')
  .replace('./project.mjs', url(project));
export const { run } = await import(url(host));
