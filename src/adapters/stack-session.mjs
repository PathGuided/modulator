// Keep input history per session and verification snapshots per tool call.
import {
  computeElixirInputDigest,
  computeTsInputDigest,
  isMixCheck,
  isVerificationCommand,
} from './pi/observations.mjs';

export function createStackSession({ observeTypeScript, observeElixir }) {
  const ts = observeTypeScript ? {
    baselineDigest: null,
    lastDigest: null,
    lastVerifiedDigest: null,
    pendingEsmError: null,
    onTsState(update) {
      switch (update.type) {
        case 'baseline':
          ts.baselineDigest ??= update.digest;
          break;
        case 'digest':
          ts.lastDigest = update.digest;
          break;
        case 'typecheck_passed':
          ts.lastVerifiedDigest = update.digest;
          break;
        case 'typecheck_failed':
          if (!update.digest || ts.lastVerifiedDigest === update.digest) ts.lastVerifiedDigest = null;
          break;
        case 'esm_error':
          ts.pendingEsmError = update.pendingEsmError;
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
      if (elixir && isMixCheck(command)) return { elixir: computeElixirInputDigest(cwd).digest };
      if (ts && (isVerificationCommand(command, cwd) || command.trim() === ts.pendingEsmError?.originalCommand)) {
        return { ts: computeTsInputDigest(cwd, { force: Boolean(ts.lastDigest) }).digest };
      }
      return null;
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
