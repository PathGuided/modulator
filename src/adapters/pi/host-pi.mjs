// Locate the installed Pi packages so callers can use Pi's libraries
// (model runtime, settings) without a runtime npm dependency.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

function packageImportEntry(pkgDir) {
  const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
  const exp = pkg.exports?.['.'];
  const rel = typeof exp === 'string' ? exp : (exp?.import ?? exp?.default ?? pkg.main ?? 'index.js');
  return pathToFileURL(join(pkgDir, rel)).href;
}

function findHostPiRoot() {
  const candidates = [];
  try {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    const piBin = execFileSync(cmd, ['pi'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      .trim()
      .split(/\r?\n/)[0];
    if (piBin) {
      let dir = dirname(realpathSync(piBin));
      for (let i = 0; i < 6; i += 1) {
        candidates.push(dir);
        const parent = dirname(dir);
        if (parent === dir) break;
        dir = parent;
      }
    }
  } catch {
    // pi not on PATH; fall back to npm root -g
  }
  try {
    const globalRoot = execFileSync('npm', ['root', '-g'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (globalRoot) candidates.push(join(globalRoot, '@earendil-works', 'pi-coding-agent'));
  } catch {
    // npm unavailable
  }
  for (const dir of candidates) {
    const pkgPath = join(dir, 'package.json');
    if (!existsSync(pkgPath)) continue;
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
      if (pkg.name === '@earendil-works/pi-coding-agent') return dir;
    } catch {
      // ignore
    }
  }
  return null;
}

export async function loadHostPi() {
  try {
    const [piAgent, piAi] = await Promise.all([
      import('@earendil-works/pi-coding-agent'),
      import('@earendil-works/pi-ai'),
    ]);
    return { piAgent, piAi };
  } catch {
    const piRoot = findHostPiRoot();
    if (!piRoot) {
      throw new Error(
        'Could not locate @earendil-works/pi-coding-agent. Install Pi globally (`npm i -g @earendil-works/pi-coding-agent`) and retry.',
      );
    }
    const piAiDir = [
      join(piRoot, 'node_modules', '@earendil-works', 'pi-ai'),
      join(piRoot, '..', 'pi-ai'),
    ].find((d) => existsSync(join(d, 'package.json')));
    if (!piAiDir) {
      throw new Error(`Found Pi at ${piRoot} but could not locate @earendil-works/pi-ai.`);
    }
    const [piAgent, piAi] = await Promise.all([
      import(packageImportEntry(piRoot)),
      import(packageImportEntry(piAiDir)),
    ]);
    return { piAgent, piAi };
  }
}
