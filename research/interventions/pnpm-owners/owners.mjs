// Research only. Restrict the surface to direct literals and simple root adds.
// No resolution of aliases, inference of scope or automatic package operations.
import { posix } from 'node:path';

export const arms = ['stock', 'declarations', 'imports', 'quotedGap', 'joined', 'productionGap'];
const scopes = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];
const unique = paths => [...new Set(paths)].sort();

function enclosing(file, manifests) {
  let dir = posix.dirname(file);
  while (true) {
    const path = posix.join(dir, 'package.json');
    if (manifests.has(path)) return path;
    if (dir === '.') return null;
    dir = posix.dirname(dir);
  }
}

export function observe(event, inventory) {
  if (event.tool !== 'bash' || event.exit_code !== 1 ||
      !/^\s*ERR_PNPM_ADDING_TO_ROOT\b/m.test(event.output_excerpt)) return null;
  const dep = /^pnpm add ((?:@[\w-]+\/)?[\w.-]+)@\d+\.\d+\.\d+$/.exec(event.command)?.[1];
  if (!dep) return null;
  const files = inventory();
  if (!files) return null;
  const manifests = new Set(Object.keys(files).filter(path => posix.basename(path) === 'package.json'));
  const declarations = [], imports = [], quoted = [];
  for (const path of manifests) {
    let data;
    try { data = JSON.parse(files[path]); } catch { return null; }
    for (const scope of scopes) {
      const version = data?.[scope]?.[dep];
      if (typeof version === 'string') declarations.push({ path, scope, version });
    }
  }
  for (const [source, content] of Object.entries(files)) {
    if (!/\.[cm]?[jt]s$/.test(source)) continue;
    const path = enclosing(source, manifests);
    if (!path) continue;
    for (const [index, line] of content.split(/\r?\n/).entries()) {
      for (const literal of line.matchAll(/(['"])([^'"\\\n]+)\1/g)) {
        if (literal[2] !== dep && !literal[2].startsWith(dep + '/')) continue;
        const entry = { path, source, line: index + 1 };
        quoted.push(entry);
        const prefix = line.slice(0, literal.index);
        if (/^\s*(?:\/\/|\/\*|\*)/.test(prefix)) continue;
        if (/\b(?:require|import)\s*\(\s*$/.test(prefix) ||
            /^\s*(?:import|export)\b(?:.*\bfrom)?\s*$/.test(prefix)) imports.push(entry);
      }
    }
  }
  return { dep, declarations, imports, quoted };
}

export function candidates(observation, arm) {
  if (arm === 'stock' || !observation) return [];
  const { declarations, imports, quoted } = observation;
  const declared = unique(declarations.map(d => d.path));
  if (arm === 'declarations') return declared;
  const users = unique((arm === 'quotedGap' ? quoted : imports).map(row => row.path));
  if (arm === 'productionGap') return users.filter(path =>
    !declarations.some(d => d.path === path && d.scope === 'dependencies'));
  return arm === 'imports' ? users : users.filter(path => !declared.includes(path));
}
