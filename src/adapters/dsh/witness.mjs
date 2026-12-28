// Searches for executable counterexamples ("witnesses") with a separate `dsh --profile headless` process.
// The rules for probes, their second run in a fresh copy, the replay and the messages are those of the
// Pi adapter (`../pi/witness.mjs`). Only the search differs: another host does it, in its file sandbox.
// Pure Node >=22.19 ESM, zero external dependencies.

import { execFile } from 'node:child_process';
import { constants, existsSync, realpathSync, rmSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, stat } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';
import { promisify } from 'node:util';
import { SECOND_LOOK_MAX_CHARS } from '../../harness/second-look.mjs';
import { isPathInsideDir } from '../../packs/local-files.mjs';
import { createIsolatedWorkspace, resolveExternalBaseDir } from '../pi/isolated-review.mjs';
import { extraCheckModel, hasChange } from '../pi/spawn-review.mjs';
import { parseWitnessReply, probeDestination, replayWitnesses, resolveProbeFile, searchPrompt } from '../pi/witness.mjs';
import { parseDshModel, runDsh } from './spawn-review.mjs';

export const DSH_WITNESS_TIMEOUT_MS = 10 * 60_000;

const execFileAsync = promisify(execFile);
// Git ignores these, but probes need them. Other ignored files can hold secrets and are not copied.
const DEPENDENCY_DIRS = new Set(['node_modules', '.venv', 'venv', 'vendor', 'deps', '_build']);

/** The copy in which the other model works: the change and the installed dependencies. */
async function createSearchCopy({ root, baseSha, baseline, scratchDir, signal }) {
  const workspace = createIsolatedWorkspace({ cwd: root, scratchDir, sessionId: 'copy', baseSha, baseline });
  const remove = () => rm(workspace.containerPath, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  try {
    if (workspace.kind !== 'git_worktree') throw new Error('there is no Git commit to compare the change with');
    const path = realpathSync.native(workspace.workspacePath);
    const { stdout } = await execFileAsync('git', ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'], {
      cwd: root, signal, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
    });
    // A dependency folder can also be a link to another checkout, so its content is copied.
    for (const listed of [...stdout.split('\0'), ...workspace.omittedLinks]) {
      const name = listed.replace(/\/$/, '');
      const to = join(path, name);
      if (!DEPENDENCY_DIRS.has(basename(name)) || existsSync(to)) continue;
      const from = await realpath(join(root, name)).catch(() => null);
      if (!from || !(await stat(from)).isDirectory()) continue;
      await mkdir(dirname(to), { recursive: true });
      await cp(from, to, {
        recursive: true, verbatimSymlinks: true, preserveTimestamps: true, mode: constants.COPYFILE_FICLONE,
        filter() {
          signal.throwIfAborted();
          return true;
        },
      });
    }
    return { path, remove };
  } catch (error) {
    await remove();
    throw error;
  }
}

/** Freeze a probe without paths of the other model's copy, or return null if it cannot be used. */
async function freezeProbe(witness, index, { root, witnessDir, advRepo }) {
  const source = await resolveProbeFile(witness, { witnessDir, advRepo });
  if (!source) return null;
  const local = text => text.replaceAll(advRepo, '.');
  const inRepo = isPathInsideDir(source, advRepo);
  // A probe that was only saved in the repository runs from that place.
  const relDest = witness.relDest || (inRepo ? relative(advRepo, source) : '');
  if (relDest) {
    const dest = probeDestination(root, relDest);
    if (!dest || existsSync(dest)) return null; // It would replace a file of the project.
  }
  return {
    ...witness, relDest,
    runCmd: local(witness.runCmd),
    path: inRepo ? join(witnessDir, `probe-${index + 1}-${basename(source)}`) : source,
    code: local(await readFile(source, 'utf8')),
  };
}

/**
 * Let `model` look for counterexamples to the change in `root` with `dsh`. The result has the form of
 * `findWitnesses` of the Pi adapter: `{ model, witnesses, dispose }` with the probes that also failed
 * here, or `{ skipped }` with the reason. Never rejects.
 */
export async function findDshWitnesses({
  host, root, baseSha = null, baseline = null, scratchDir, model: reference, task = '', timeoutMs = DSH_WITNESS_TIMEOUT_MS,
  remainingMs = Infinity, signal = null, env = process.env, probeTimeoutMs,
}) {
  const { model, thinking } = extraCheckModel(reference);
  if (!task.trim()) return { skipped: 'there is no spec and no message of the user to compare the change with' };
  if (!(remainingMs > 0)) return { skipped: 'the time limit for this task was reached' };
  const deadline = remainingMs < 2 ** 31 ? AbortSignal.timeout(Math.floor(remainingMs)) : null;
  const limit = AbortSignal.any([signal, deadline].filter(Boolean));
  let container = null;
  let copy = null;
  const dispose = () => {
    if (!container) return;
    try { rmSync(container, { recursive: true, force: true }); } catch { /* Outside the project, so it does no harm. */ }
  };
  const witnesses = [];
  try {
    limit.throwIfAborted();
    if (task.length > SECOND_LOOK_MAX_CHARS) return { skipped: 'the task is too large for one request' };
    if (!baseline && !await hasChange(root, { baseSha, signal: limit })) return { skipped: 'there is no change to check' };
    container = realpathSync.native(await mkdtemp(join(resolveExternalBaseDir(scratchDir, root, 'witness'), 'pass-')));
    const witnessDir = join(container, 'probes');
    await mkdir(witnessDir);
    copy = await createSearchCopy({ root, baseSha, baseline, scratchDir: container, signal: limit });

    const searchTimeout = AbortSignal.timeout(timeoutMs);
    const { text, error } = await runDsh({
      host, mode: 'off', input: searchPrompt({ task, witnessDir }),
      // A level that the model does not know makes `dsh` refuse the request, so only an explicit one is set.
      selection: { ...parseDshModel(model), ...(thinking ? { reasoningEffort: thinking } : {}) },
      workspacePath: copy.path, containerPath: container, writableDir: witnessDir,
      signal: AbortSignal.any([limit, searchTimeout]),
    });
    limit.throwIfAborted();
    if (searchTimeout.aborted) return { skipped: `it took more than ${timeoutMs} ms` };
    if (error !== undefined) return { skipped: error };
    const listed = parseWitnessReply({ role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text }] });
    if (!listed) return { skipped: 'the reply had no list of witnesses' };

    for (const [index, witness] of listed.entries()) {
      const probe = await freezeProbe(witness, index, { root, witnessDir, advRepo: copy.path });
      if (!probe) continue;
      // One at a time, because a probe that cannot run must not discard the others.
      const run = await replayWitnesses({ witnesses: [probe] }, { root, baseSha, baseline, signal: limit, env, probeTimeoutMs });
      limit.throwIfAborted();
      witnesses.push(...run.witnesses ?? []);
    }
    return { model, witnesses, dispose };
  } catch (error) {
    witnesses.length = 0;
    if (signal?.aborted) return { skipped: 'it was cancelled' };
    return { skipped: deadline?.aborted ? 'the time limit for this task was reached' : String(error?.message ?? error) };
  } finally {
    await copy?.remove();
    if (!witnesses.length) dispose();
  }
}
