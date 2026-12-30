// Local JSONL event store for live Pi Modulator v2 events.
// Kept separate from `pi-hooks.mjs` so embedded-runtime bundles that do not use
// on-disk event persistence do not pull in descriptor-only `node:fs` imports
// (`appendFileSync`, `fchmodSync`, `fstatSync`).

import { createHash } from 'node:crypto';
import {
  appendFileSync,
  closeSync,
  constants,
  existsSync,
  fchmodSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { canonicalizeRepoPath, withStoreLock } from '../../packs/local-files.mjs';
import { validateEvent } from '../../contracts/index.mjs';
import { checkoutRoot, isPathOutsideCheckout } from './observations.mjs';

const RE_SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

/**
 * Compute a collision-free, cross-platform-safe filename for a session's live v2 events JSONL,
 * mirroring `safeSessionFileName` in `src/packs/record-store.mjs`.
 */
export function safeSessionEventsFileName(sessionId) {
  if (typeof sessionId !== 'string' || !RE_SESSION_ID.test(sessionId)) {
    throw new TypeError('Invalid sessionId');
  }
  const encode = /[A-Z:]/.test(sessionId) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/.test(sessionId);
  const base = encode ? `~${createHash('sha256').update(sessionId).digest('hex')}` : sessionId;
  return `${base}.events.jsonl`;
}

/**
 * Default live v2 events directory inside the out-of-repo state directory.
 */
export function defaultEventsDir(stateDir) {
  return join(resolve(stateDir), 'events');
}

function assertEventsDirOutsideCheckout(eventsDir, repoPath) {
  if (!repoPath) return;
  const absRepo = resolve(repoPath);
  const gitRoot = checkoutRoot(absRepo);
  if (!isPathOutsideCheckout(eventsDir, absRepo) || !isPathOutsideCheckout(eventsDir, gitRoot)) {
    throw new Error(`Refused event storage inside repository checkout (${gitRoot}): ${eventsDir}`);
  }
}

function checkPrivateRegularFile(targetPath) {
  const stat = lstatSync(targetPath, { throwIfNoEntry: false });
  if (stat && (!stat.isFile() || stat.nlink !== 1 || (process.getuid && stat.uid !== process.getuid()))) {
    throw new Error(`Expected a regular event file without symlinks or additional hard links at ${targetPath}`);
  }
  return stat;
}

/**
 * Create a local JSONL store for live v2 `ModulatorEvent` objects strictly outside the
 * repository checkout (`<stateDir>/events/<safeSessionId>.events.jsonl`).
 * Rejects paths inside the repository checkout fail-closed.
 */
export function createPiEventStore({ stateDir, eventsDir = null, repoPath = process.cwd() } = {}) {
  const resolvedEventsDir = eventsDir
    ? resolve(eventsDir)
    : stateDir
      ? defaultEventsDir(stateDir)
      : null;
  if (!resolvedEventsDir) {
    throw new TypeError('createPiEventStore requires stateDir or eventsDir');
  }
  const resolvedStateDir = stateDir ? resolve(stateDir) : resolve(resolvedEventsDir, '..');
  assertEventsDirOutsideCheckout(resolvedEventsDir, repoPath);
  const location = canonicalizeRepoPath(resolvedEventsDir);
  const checkLocation = () => {
    const stat = lstatSync(resolvedEventsDir, { throwIfNoEntry: false });
    if (canonicalizeRepoPath(resolvedEventsDir) !== location ||
        (stat && (!stat.isDirectory() || (process.getuid && (stat.uid !== process.getuid() || (stat.mode & 0o077)))))) {
      throw new Error('Expected a private events directory without symlinks (mode 0700)');
    }
  };
  checkLocation();

  function filePathForSession(sessionId) {
    return join(resolvedEventsDir, safeSessionEventsFileName(sessionId));
  }

  function readFileEvents(filePath, expectedSessionId = null) {
    checkLocation();
    const stat = checkPrivateRegularFile(filePath);
    if (!stat) return [];
    const fd = openSync(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    let raw;
    try {
      const opened = fstatSync(fd);
      if (opened.dev !== stat.dev || opened.ino !== stat.ino || opened.nlink !== 1 || !opened.isFile()) {
        throw new Error('Event file changed while opening');
      }
      raw = readFileSync(fd, 'utf8');
    } finally {
      closeSync(fd);
    }
    if (raw && !raw.endsWith('\n')) throw new Error('Incomplete event log');
    const out = [];
    for (const [idx, line] of raw.split('\n').entries()) {
      if (!line.trim()) continue;
      let parsed;
      try {
        parsed = JSON.parse(line);
      } catch {
        throw new Error(`Invalid JSON in event log ${filePath} line ${idx + 1}`);
      }
      const check = validateEvent(parsed);
      if (!check.ok) {
        throw new Error(`Invalid v2 event in ${filePath} line ${idx + 1}: ${check.errors.join('; ')}`);
      }
      if (expectedSessionId !== null && parsed.session_id !== expectedSessionId) {
        throw new Error(`Session mismatch in event log ${filePath} line ${idx + 1}`);
      }
      if (filePathForSession(parsed.session_id) !== filePath || (out.length && parsed.seq <= out.at(-1).seq)) {
        throw new Error('Invalid event session or sequence');
      }
      out.push(parsed);
    }
    return out;
  }

  const cursors = new Map();
  function nextSequence(sessionId) {
    checkLocation();
    const path = filePathForSession(sessionId);
    const stat = checkPrivateRegularFile(path);
    const cached = cursors.get(sessionId);
    if (stat && cached && stat.dev === cached.dev && stat.ino === cached.ino && stat.size === cached.size) {
      return cached.next;
    }
    return (readFileEvents(path, sessionId).at(-1)?.seq ?? -1) + 1;
  }

  return {
    stateDir: resolvedStateDir,
    eventsDir: resolvedEventsDir,
    filePathForSession,
    nextSequence,

    write(event) {
      checkLocation();
      const check = validateEvent(event);
      if (!check.ok) {
        throw new Error(`Refused to persist invalid v2 event:\n- ${check.errors.join('\n- ')}`);
      }
      mkdirSync(resolvedEventsDir, { recursive: true, mode: 0o700 });
      checkLocation();
      const target = filePathForSession(event.session_id);
      return withStoreLock(target + '.lock', () => {
        if (event.seq < nextSequence(event.session_id)) throw new Error('Stale event sequence');
        const flags = constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | (constants.O_NOFOLLOW ?? 0);
        const fd = openSync(target, flags, 0o600);
        try {
          const stat = fstatSync(fd);
          const current = checkPrivateRegularFile(target);
          if (!stat.isFile() || stat.nlink !== 1 || current?.dev !== stat.dev || current.ino !== stat.ino) {
            throw new Error(`Unsafe event file at ${target}`);
          }
          if (stat.mode & 0o077) fchmodSync(fd, 0o600);
          const line = JSON.stringify(event) + '\n';
          appendFileSync(fd, line);
          cursors.set(event.session_id, {
            next: event.seq + 1, dev: stat.dev, ino: stat.ino, size: stat.size + Buffer.byteLength(line),
          });
        } finally {
          closeSync(fd);
        }
        return target;
      });
    },

    readSession(sessionId) {
      return readFileEvents(filePathForSession(sessionId), sessionId);
    },

    readAll() {
      checkLocation();
      if (!existsSync(resolvedEventsDir)) return [];
      const files = readdirSync(resolvedEventsDir)
        .filter((f) => f.endsWith('.events.jsonl'))
        .sort()
        .map((f) => join(resolvedEventsDir, f));
      const all = [];
      for (const file of files) {
        for (const event of readFileEvents(file)) all.push(event);
      }
      return all;
    },
  };
}
