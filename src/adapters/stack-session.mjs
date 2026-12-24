// Keep input history per session and verification snapshots per tool call.
import {
  computeElixirInputDigest,
  computeTsInputDigest,
  isMixCheck,
  isVerificationCommand,
} from './pi/observations.mjs';

const FINISH_STACK_FACT_KEYS = Object.freeze([
  'ts_input_digest',
  'ts_baseline_input_digest',
  'ts_last_verified_input_digest',
  'ts_typecheck_verified',
  'elixir_input_digest',
  'elixir_baseline_input_digest',
  'elixir_last_verified_input_digest',
  'elixir_check_verified',
  'esm_specifier_resolved',
  'ts_module_settings_preserved',
  'esm_original_command',
]);

export function finishStackEvidence(attempt) {
  if (!attempt) return {};
  const facts = {};
  for (const key of FINISH_STACK_FACT_KEYS) {
    if (Object.hasOwn(attempt.facts ?? {}, key)) facts[key] = attempt.facts[key];
  }
  return {
    ...(Object.keys(facts).length ? { facts } : {}),
    ...(attempt.missing_observations ? { missing_observations: [...attempt.missing_observations] } : {}),
  };
}

export function createStackSession({ observeTypeScript, observeElixir }) {
  const ts = observeTypeScript ? {
    baselineDigest: null,
    lastDigest: null,
    lastVerifiedDigest: null,
    pendingEsmError: null,
    onTsState(update) {
      if (!update || typeof update !== 'object') return;
      switch (update.type) {
        case 'baseline':
          if (update.digest) ts.baselineDigest ??= update.digest;
          break;
        case 'digest':
          if (update.digest) ts.lastDigest = update.digest;
          break;
        case 'typecheck_passed':
          if (update.digest) ts.lastVerifiedDigest = update.digest;
          break;
        case 'typecheck_failed':
          if (!update.digest || ts.lastVerifiedDigest === update.digest) ts.lastVerifiedDigest = null;
          break;
        case 'esm_error':
          if (update.pendingEsmError) ts.pendingEsmError = update.pendingEsmError;
          break;
        case 'esm_resolved':
          ts.pendingEsmError = null;
          break;
      }
    },
  } : null;
  const elixir = observeElixir ? { baselineDigest: null, lastDigest: null, lastVerifiedDigest: null } : null;

  return {
    beforeCall(cwd, tool, command) {
      if (!cwd || tool !== 'bash' || !command) return null;
      const digests = {};
      if (elixir && isMixCheck(command)) {
        digests.elixir = computeElixirInputDigest(cwd).digest;
      }
      if (ts && (isVerificationCommand(command, cwd) || command.trim() === ts.pendingEsmError?.originalCommand)) {
        digests.ts = computeTsInputDigest(cwd, { force: Boolean(ts.lastDigest) }).digest;
      }
      return Object.keys(digests).length > 0 ? digests : null;
    },
    contexts(start) {
      return {
        tsContext: ts && { ...ts, startDigest: start?.ts },
        elixirContext: elixir,
        elixirStartDigest: start?.elixir,
      };
    },
  };
}
