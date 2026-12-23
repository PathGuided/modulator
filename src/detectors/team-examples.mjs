// Team example detectors for Pi Modulator v2.
// Implements `rollback_verified` from the plan's "One team rule" section.
// Verifies trusted adapter test-result observations matching the edited migration
// and current revision — NEVER accepts naive command prefixes.

import { globMatch } from '../contracts/patterns.mjs';
import {
  collectTestRuns,
  detectorResult,
  extractOrigin,
  getChangedFiles,
  getLatestDiffSha256,
  hasMissingObservation,
  isCancelledOrTimedOut,
  normalizePath,
  unknownResult,
} from './helpers.mjs';

const RE_ROLLBACK_CASE = /\b(?:down|rollback|revert)\b/i;

function getCurrentMigrationRevision(event, state) {
  const facts = event?.observations?.facts;
  if (typeof facts?.migration_revision_sha256 === 'string' && facts.migration_revision_sha256.length > 0) {
    return facts.migration_revision_sha256;
  }
  return getLatestDiffSha256(event, state);
}

function getTargetMigrationPath(event, state, origin) {
  if (typeof origin?.path === 'string' && origin.path.trim()) {
    return normalizePath(origin.path);
  }
  const factPath = event?.observations?.facts?.migration_path;
  if (typeof factPath === 'string' && factPath.trim()) {
    return normalizePath(factPath);
  }
  const changed = getChangedFiles(event, state);
  if (Array.isArray(changed)) {
    const migrations = changed.filter((f) => globMatch('**/migrations/**', f) || globMatch('db/migrations/**', f));
    if (migrations.length === 1) {
      return migrations[0];
    }
  }
  return null;
}

export const TEAM_EXAMPLE_DETECTORS = Object.freeze([
  Object.freeze({
    name: 'rollback_verified',
    description:
      'Expectation detector verifying a trusted adapter test-result observation proving rollback succeeded for the edited migration and current revision (never a naive command prefix).',
    events: ['tool_result', 'finish'],
    supportsExpect: true,
    run: (event, state, paramsOrOrigin) => {
      if (isCancelledOrTimedOut(event)) return unknownResult();
      if (hasMissingObservation(event, ['test_runs', 'git', 'rollback'])) {
        return unknownResult();
      }

      const origin = extractOrigin(state, paramsOrOrigin);
      const currentRevision = getCurrentMigrationRevision(event, state);
      const targetMigration = getTargetMigrationPath(event, state, origin);

      if (!currentRevision || !targetMigration) {
        return unknownResult();
      }

      const runs = collectTestRuns(event, state);
      if (runs.length === 0) {
        return unknownResult();
      }

      const facts = event?.observations?.facts ?? {};
      const latestByKey = new Map();
      let sawIncompleteEvidence = false;

      for (const { run } of runs) {
        if (!run || typeof run !== 'object') continue;

        // Require explicit target field matching the edited migration (not command-string guessing).
        if (typeof run.target !== 'string' || !run.target.trim()) {
          sawIncompleteEvidence = true;
          continue;
        }
        const normTarget = normalizePath(run.target);
        if (normTarget !== targetMigration) {
          continue;
        }

        // Require explicit revision digest matching the current revision.
        if (typeof run.revision_sha256 !== 'string' || !run.revision_sha256) {
          sawIncompleteEvidence = true;
          continue;
        }
        if (run.revision_sha256 !== currentRevision) {
          continue;
        }

        const key = `${normTarget}|${typeof run.command === 'string' ? run.command.trim().toLowerCase() : ''}`;

        // A failing run on this migration & revision supersedes any earlier pass.
        if (
          run.passed !== true ||
          (run.exit_code !== undefined && run.exit_code !== null && run.exit_code !== 0) ||
          (Array.isArray(run.failed_cases) && run.failed_cases.length > 0)
        ) {
          latestByKey.set(key, 'fail');
          continue;
        }

        // Require structured rollback evidence (passed_cases includes down/rollback/revert OR adapter rollback_check_verified fact).
        const hasRollbackCase =
          Array.isArray(run.passed_cases) && run.passed_cases.some((c) => typeof c === 'string' && RE_ROLLBACK_CASE.test(c));
        const adapterVerified = facts.rollback_check_verified === true;

        if (hasRollbackCase || adapterVerified) {
          latestByKey.set(key, 'pass');
        } else {
          sawIncompleteEvidence = true;
        }
      }

      if (latestByKey.size > 0) {
        return detectorResult([...latestByKey.values()].every((status) => status === 'pass'));
      }

      return sawIncompleteEvidence ? unknownResult() : detectorResult(false);
    },
  }),
]);
