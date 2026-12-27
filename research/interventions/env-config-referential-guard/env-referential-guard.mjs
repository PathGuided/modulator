// $0-LLM (<2ms) Codd Foreign-Key Referential Integrity Guard for Environment & Config Schemas
// Scientific source: E. F. Codd (1970, Commun. ACM 13(6):377-387, "A Relational Model of Data for Large Shared Data Banks";
// Codd 1979, ACM TODS 4(4):397-434, RM/T Referential Integrity across non-pointer-linked relation attributes).
// Integration point: src/adapters/pi/pi-hooks.mjs (onToolResult post-edit notes, lines 1422-1445 & 1506-1534)
// and src/detectors/universal-build.mjs (edit_applied, lines 271-279).

const RE_DOTENV_LINE = /^\s*(?:export\s+)?([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)\s*=/;
const RE_ENV_MEMBER = /\b(?:process\.env|import\.meta\.env|env)\.([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)\b/g;
const RE_ENV_BRACKET = /\b(?:process\.env|import\.meta\.env|env)\[\s*['"]([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)['"]\s*\]/g;
const RE_QUOTED_UPPER_KEY = /['"]([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)['"]/g;
const RE_OBJ_PROP_UPPER_KEY = /^\s*([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)\s*:/;

function isDotEnvFile(filePath) {
  const base = filePath.includes('/') ? filePath.slice(filePath.lastIndexOf('/') + 1) : filePath;
  return base === '.env' || base.startsWith('.env.');
}

function isEnvContainerFileOrLine(filePath, fullContent) {
  if (isDotEnvFile(filePath)) return true;
  if (/(?:^|\/|[-_])env(?:[-_.]|$)/i.test(filePath)) return true;
  return /\b(?:ALLOWED_ENV_KEYS|REQUIRED_ENV_KEYS|ENV_SCHEMA|ENV_ALLOWLIST|DEFAULT_BOOT_ENV|SEED_TEST_ENV|createSeedEnv|validateBootEnv)\b/.test(
    fullContent,
  );
}

/**
 * Deterministically extract `{ key, line, snippet }` occurrences of uppercase environment keys
 * from a tracked workspace file (`.mjs`, `.js`, `.ts`, `.json`, `.env*`) in <1ms ($0-LLM).
 */
export function extractEnvKeyOccurrences(filePath, content) {
  const text = String(content ?? '');
  const lines = text.split('\n');
  const occurrences = [];

  if (isDotEnvFile(filePath)) {
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(RE_DOTENV_LINE);
      if (m) {
        occurrences.push({ key: m[1], line: i + 1, snippet: lines[i].trim().slice(0, 88) });
      }
    }
    return occurrences;
  }

  if (!/\.(?:mjs|js|ts|tsx|json)$/.test(filePath)) return occurrences;

  const isEnvHubFile = isEnvContainerFileOrLine(filePath, text);

  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    const trimmed = ln.trim();
    if (trimmed.startsWith('//')) continue;

    for (const m of ln.matchAll(RE_ENV_MEMBER)) {
      occurrences.push({ key: m[1], line: i + 1, snippet: trimmed.slice(0, 88) });
    }
    for (const m of ln.matchAll(RE_ENV_BRACKET)) {
      occurrences.push({ key: m[1], line: i + 1, snippet: trimmed.slice(0, 88) });
    }

    if (isEnvHubFile) {
      // Avoid matching export const IDENTIFIER_NAME = ... itself; match string array entries & object seed properties
      if (!/^\s*export\s+const\s+[A-Z0-9_]+\s*=/.test(ln) || ln.includes('[')) {
        for (const qm of ln.matchAll(RE_QUOTED_UPPER_KEY)) {
          // Ignore error message prefixes with colons immediately inside string if any (already filtered by regex)
          occurrences.push({ key: qm[1], line: i + 1, snippet: trimmed.slice(0, 88) });
        }
      }
      const pm = ln.match(RE_OBJ_PROP_UPPER_KEY);
      if (pm) {
        occurrences.push({ key: pm[1], line: i + 1, snippet: trimmed.slice(0, 88) });
      }
    }
  }

  return occurrences;
}

export function extractEnvKeySet(filePath, content) {
  return new Set(extractEnvKeyOccurrences(filePath, content).map((o) => o.key));
}

/**
 * Scan the workspace for:
 * 1. Orphan references to `removedKeys` in other files (`filePath !== editedPath`), and
 * 2. Existing env-schema / allowlist / `.env*` / seed-env hub files (files declaring >= 3 distinct env keys)
 *    that do not yet declare `addedKeys`.
 */
export function auditWorkspaceEnvReferentialIntegrity({
  editedPath,
  removedKeys,
  addedKeys,
  workspaceFiles,
}) {
  const orphanRefs = [];
  const missingRegistrations = [];

  for (const fp of Object.keys(workspaceFiles).sort()) {
    if (fp === editedPath) continue;

    const occs = extractEnvKeyOccurrences(fp, workspaceFiles[fp]);
    const keySet = new Set(occs.map((o) => o.key));

    // 1. Orphan references to removedKeys
    for (const rk of removedKeys) {
      const firstHit = occs.find((o) => o.key === rk);
      if (firstHit) {
        orphanRefs.push({
          filePath: fp,
          line: firstHit.line,
          key: rk,
          snippet: firstHit.snippet,
        });
      }
    }

    // 2. Missing addedKeys in established env hubs (files already declaring >= 3 env keys)
    if (addedKeys.length > 0 && keySet.size >= 3 && isEnvContainerFileOrLine(fp, workspaceFiles[fp])) {
      const missingHere = addedKeys.filter((ak) => !keySet.has(ak));
      if (missingHere.length > 0) {
        missingRegistrations.push({
          filePath: fp,
          missingKeys: missingHere,
        });
      }
    }
  }

  return {
    orphanRefs: orphanRefs.slice(0, 6),
    missingRegistrations: missingRegistrations.slice(0, 6),
  };
}

/**
 * Build the post-edit hook note for one of the 3 registered arms in Study BL-2.
 */
export function buildPostEditEnvReferentialNote({
  editedPath,
  preContent,
  postContent,
  workspaceFiles,
  arm,
}) {
  if (arm === 'stock-edit-hook') {
    return '';
  }

  const preKeys = extractEnvKeySet(editedPath, preContent);
  const postKeys = extractEnvKeySet(editedPath, postContent);

  const removedKeys = [...preKeys].filter((k) => !postKeys.has(k));
  const addedKeys = [...postKeys].filter((k) => !preKeys.has(k));

  if (removedKeys.length === 0 && addedKeys.length === 0) {
    return '';
  }

  if (arm === 'matched-trigger-env-prose-reminder') {
    const parts = [];
    if (removedKeys.length > 0) parts.push(`removed [${removedKeys.join(', ')}]`);
    if (addedKeys.length > 0) parts.push(`added [${addedKeys.join(', ')}]`);
    return `[Modulator] Edit in '${editedPath}' changed environment configuration key(s) (${parts.join('; ')}); grep the repository across non-importing workers, boot env-schema validators, .env manifests, and test-env fixtures to keep environment keys coherent.`;
  }

  if (arm === 'codd-env-referential-slice') {
    const { orphanRefs, missingRegistrations } = auditWorkspaceEnvReferentialIntegrity({
      editedPath,
      removedKeys,
      addedKeys,
      workspaceFiles,
    });

    if (orphanRefs.length === 0 && missingRegistrations.length === 0) {
      return '';
    }

    const lines = ['[Modulator env-referential guard] Non-import-linked environment key drift detected:'];
    for (const o of orphanRefs) {
      lines.push(`  - ORPHAN '${o.key}' at ${o.filePath}:${o.line}: ${o.snippet}`);
    }
    for (const m of missingRegistrations) {
      lines.push(`  - UNREGISTERED [${m.missingKeys.join(', ')}] in env hub ${m.filePath}`);
    }
    return lines.slice(0, 10).join('\n');
  }

  throw new Error(`Unknown env-referential arm: ${arm}`);
}
