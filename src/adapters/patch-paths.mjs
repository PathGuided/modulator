// Paths in a multi-file patch (`*** Begin Patch`), which the patch tools of several hosts take.
// Pure Node >=22.19 ESM, zero external dependencies.

/** Every path that a patch adds, updates, deletes or moves to, once each and in order. */
export function patchPaths(patch) {
  const paths = String(patch ?? '').split('\n')
    .map((line) => /^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/s.exec(line.trim())?.[1].trim())
    .filter(Boolean);
  return [...new Set(paths)];
}
