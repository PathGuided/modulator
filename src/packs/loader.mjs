// Declarative pack discovery, `.modulator/` loading, config validation, and SHA-256 verification.
// Loads bundled universal/stack packs and agent-neutral repository `.modulator/` packs & config.
// Pure Node >=22.19 ESM, zero external dependencies.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CONTRACT_ERROR_CODES,
  PACK_LAYER_SET,
  RUN_MODE_SET,
  SCHEMA_VERSIONS,
  computePackDigest,
  validateRulePack,
} from '../contracts/index.mjs';
import {
  FORBIDDEN_PRIVILEGE_KEYS,
  assertPackNoPrivilegeExpansion,
  canonicalizeRepoPath,
} from './trust-store.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_BUNDLED_PACKS_DIR = resolve(HERE, '..', '..', 'packs');

export const MODULATOR_DIR_NAME = '.modulator';
export const MODULATOR_CONFIG_FILE = 'config.json';
export const MODULATOR_PACK_FILE = 'pack.json';
export const MODULATOR_RULES_FILE = 'rules.json';

const RE_SLUG = /^[a-z0-9][a-z0-9._-]{1,63}$/;
const RE_STACK_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const RE_SEMVER = /^[0-9]+\.[0-9]+\.[0-9]+([+-][0-9A-Za-z.-]+)?$/;

const CONFIG_ALLOWED_KEYS = new Set([
  'schema_version',
  'stacks',
  'disabled_rules',
  'mode',
  'local_only',
  'use_universal',
  'retention',
  'redaction',
  'budgets',
]);

const RETENTION_ALLOWED_KEYS = new Set(['max_age_days', 'max_records']);
const REDACTION_ALLOWED_KEYS = new Set(['extra_patterns', 'strip_file_excerpts']);
const FORBIDDEN_PRIVILEGE_SET = new Set(FORBIDDEN_PRIVILEGE_KEYS);

const SHORTHAND_RULES_ALLOWED_KEYS = new Set([
  'pack_id',
  'version',
  'owner',
  'description',
  'digest',
  'disabled_rules',
  'rules',
]);

function isPlainObject(val) {
  if (val === null || typeof val !== 'object' || Array.isArray(val)) return false;
  const proto = Object.getPrototypeOf(val);
  return proto === Object.prototype || proto === null;
}

function isInsideRoot(targetPath, rootDir) {
  const rel = relative(resolve(rootDir), resolve(targetPath));
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
}

function slugifyRepoName(repoPath, suffix = 'team') {
  const base = basename(repoPath)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[^a-z0-9]+|[-._]+$/g, '');
  const prefix = base && /^[a-z0-9]/.test(base) ? base.slice(0, 48) : 'repo';
  const candidate = `${prefix}-${suffix}`.slice(0, 64);
  return RE_SLUG.test(candidate) ? candidate : `repo-${suffix}`;
}

function readJsonFile(filePath) {
  let text;
  try {
    text = readFileSync(filePath, 'utf8');
  } catch (err) {
    return {
      ok: false,
      error: `Failed to read ${filePath}: ${err.message}`,
      code: 'READ_ERROR',
    };
  }
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (err) {
    return {
      ok: false,
      error: `Invalid JSON in ${filePath}: ${err.message}`,
      code: 'JSON_PARSE_ERROR',
    };
  }
}

/**
 * Strictly validate `.modulator/config.json` fail-closed.
 * Rejects unknown keys, permission-expansion fields, and spend-authorization fields.
 */
export function validateRepoConfig(config) {
  const issues = [];
  if (!isPlainObject(config)) {
    issues.push({
      code: CONTRACT_ERROR_CODES.INVALID_TYPE,
      path: 'config',
      message: 'config: expected plain JSON object',
    });
    return { ok: false, errors: issues.map((i) => i.message), issues };
  }

  for (const key of Object.keys(config)) {
    if (FORBIDDEN_PRIVILEGE_SET.has(key)) {
      issues.push({
        code: CONTRACT_ERROR_CODES.UNKNOWN_KEY,
        path: `config.${key}`,
        message: `config.${key}: repository config cannot declare "${key}" (permission expansion or spend authorization is forbidden)`,
      });
    } else if (!CONFIG_ALLOWED_KEYS.has(key)) {
      issues.push({
        code: CONTRACT_ERROR_CODES.UNKNOWN_KEY,
        path: `config.${key}`,
        message: `config.${key}: unknown property "${key}"`,
      });
    }
  }

  if (Object.hasOwn(config, 'schema_version') && config.schema_version !== 'pathguided-modulator-config/v2') {
    issues.push({
      code: CONTRACT_ERROR_CODES.INVALID_ENUM,
      path: 'config.schema_version',
      message: 'config.schema_version: expected "pathguided-modulator-config/v2"',
    });
  }

  if (Object.hasOwn(config, 'stacks')) {
    if (!Array.isArray(config.stacks) || config.stacks.length > 32) {
      issues.push({
        code: CONTRACT_ERROR_CODES.INVALID_TYPE,
        path: 'config.stacks',
        message: 'config.stacks: expected array of <= 32 stack pack names',
      });
    } else {
      config.stacks.forEach((name, idx) => {
        if (typeof name !== 'string' || !RE_STACK_NAME.test(name)) {
          issues.push({
            code: CONTRACT_ERROR_CODES.INVALID_FORMAT,
            path: `config.stacks[${idx}]`,
            message: `config.stacks[${idx}]: invalid stack name ${JSON.stringify(name)}`,
          });
        }
      });
    }
  }

  if (Object.hasOwn(config, 'disabled_rules')) {
    if (
      !Array.isArray(config.disabled_rules) ||
      config.disabled_rules.length > 200 ||
      new Set(config.disabled_rules).size !== config.disabled_rules.length
    ) {
      issues.push({
        code: CONTRACT_ERROR_CODES.INVALID_TYPE,
        path: 'config.disabled_rules',
        message: 'config.disabled_rules: expected <= 200 unique rule IDs',
      });
    } else {
      config.disabled_rules.forEach((id, idx) => {
        if (typeof id !== 'string' || !RE_SLUG.test(id)) {
          issues.push({
            code: CONTRACT_ERROR_CODES.INVALID_FORMAT,
            path: `config.disabled_rules[${idx}]`,
            message: `config.disabled_rules[${idx}]: invalid rule ID ${JSON.stringify(id)}`,
          });
        }
      });
    }
  }

  if (Object.hasOwn(config, 'mode') && !RUN_MODE_SET.has(config.mode)) {
    issues.push({
      code: CONTRACT_ERROR_CODES.INVALID_ENUM,
      path: 'config.mode',
      message: 'config.mode: expected active, silent, or off',
    });
  }

  for (const boolKey of ['local_only', 'use_universal']) {
    if (Object.hasOwn(config, boolKey) && typeof config[boolKey] !== 'boolean') {
      issues.push({
        code: CONTRACT_ERROR_CODES.INVALID_TYPE,
        path: `config.${boolKey}`,
        message: `config.${boolKey}: expected boolean`,
      });
    }
  }

  if (Object.hasOwn(config, 'retention')) {
    const r = config.retention;
    if (!isPlainObject(r)) {
      issues.push({
        code: CONTRACT_ERROR_CODES.INVALID_TYPE,
        path: 'config.retention',
        message: 'config.retention: expected plain object',
      });
    } else {
      for (const k of Object.keys(r)) {
        if (!RETENTION_ALLOWED_KEYS.has(k)) {
          issues.push({
            code: CONTRACT_ERROR_CODES.UNKNOWN_KEY,
            path: `config.retention.${k}`,
            message: `config.retention.${k}: unknown property "${k}"`,
          });
        }
      }
      if (Object.hasOwn(r, 'max_age_days')) {
        if (typeof r.max_age_days !== 'number' || !Number.isSafeInteger(r.max_age_days) || r.max_age_days < 1 || r.max_age_days > 3650) {
          issues.push({
            code: CONTRACT_ERROR_CODES.INVALID_RANGE,
            path: 'config.retention.max_age_days',
            message: 'config.retention.max_age_days: expected integer in [1, 3650]',
          });
        }
      }
      if (Object.hasOwn(r, 'max_records')) {
        if (typeof r.max_records !== 'number' || !Number.isSafeInteger(r.max_records) || r.max_records < 1 || r.max_records > 1000000) {
          issues.push({
            code: CONTRACT_ERROR_CODES.INVALID_RANGE,
            path: 'config.retention.max_records',
            message: 'config.retention.max_records: expected integer in [1, 1000000]',
          });
        }
      }
    }
  }

  if (Object.hasOwn(config, 'redaction')) {
    const red = config.redaction;
    if (!isPlainObject(red)) {
      issues.push({
        code: CONTRACT_ERROR_CODES.INVALID_TYPE,
        path: 'config.redaction',
        message: 'config.redaction: expected plain object',
      });
    } else {
      for (const k of Object.keys(red)) {
        if (!REDACTION_ALLOWED_KEYS.has(k)) {
          issues.push({
            code: CONTRACT_ERROR_CODES.UNKNOWN_KEY,
            path: `config.redaction.${k}`,
            message: `config.redaction.${k}: unknown property "${k}"`,
          });
        }
      }
      if (Object.hasOwn(red, 'strip_file_excerpts') && typeof red.strip_file_excerpts !== 'boolean') {
        issues.push({
          code: CONTRACT_ERROR_CODES.INVALID_TYPE,
          path: 'config.redaction.strip_file_excerpts',
          message: 'config.redaction.strip_file_excerpts: expected boolean',
        });
      }
      if (Object.hasOwn(red, 'extra_patterns')) {
        if (
          !Array.isArray(red.extra_patterns) ||
          red.extra_patterns.length > 64 ||
          !red.extra_patterns.every((p) => typeof p === 'string' && p.length > 0 && p.length <= 256)
        ) {
          issues.push({
            code: CONTRACT_ERROR_CODES.INVALID_TYPE,
            path: 'config.redaction.extra_patterns',
            message: 'config.redaction.extra_patterns: expected array of <= 64 non-empty pattern strings',
          });
        }
      }
    }
  }

  if (Object.hasOwn(config, 'budgets')) {
    const b = config.budgets;
    if (!isPlainObject(b)) {
      issues.push({
        code: CONTRACT_ERROR_CODES.INVALID_TYPE,
        path: 'config.budgets',
        message: 'config.budgets: expected plain object (strictly clamped to user/adapter ceilings)',
      });
    } else {
      const budgetSections = {
        start: new Set(['max_bytes', 'max_tokens', 'max_messages', 'stable_prefix']),
        mid_session: new Set(['max_messages_per_turn', 'max_bytes_per_turn', 'default_cooldown_turns', 'append_at_turn_tail']),
        retries: new Set([
          'max_tool_refusals_per_session',
          'max_finish_refusals_per_session',
          'max_refusals_per_unresolved_state',
          'max_review_passes_per_session',
          'max_review_depth',
        ]),
        parent_task_limits: new Set(['max_elapsed_ms', 'max_spend_usd', 'charge_reviews_and_retries']),
      };
      for (const [sec, secVal] of Object.entries(b)) {
        if (!Object.hasOwn(budgetSections, sec)) {
          issues.push({
            code: CONTRACT_ERROR_CODES.UNKNOWN_KEY,
            path: `config.budgets.${sec}`,
            message: `config.budgets.${sec}: unknown budget section "${sec}"`,
          });
          continue;
        }
        if (!isPlainObject(secVal)) {
          issues.push({
            code: CONTRACT_ERROR_CODES.INVALID_TYPE,
            path: `config.budgets.${sec}`,
            message: `config.budgets.${sec}: expected plain object`,
          });
          continue;
        }
        for (const k of Object.keys(secVal)) {
          if (!budgetSections[sec].has(k)) {
            issues.push({
              code: CONTRACT_ERROR_CODES.UNKNOWN_KEY,
              path: `config.budgets.${sec}.${k}`,
              message: `config.budgets.${sec}.${k}: unknown property "${k}"`,
            });
          }
        }
      }
    }
  }

  return {
    ok: issues.length === 0,
    errors: issues.map((i) => i.message),
    issues,
  };
}

/**
 * Load and validate `<repo>/.modulator/config.json` if present.
 */
export function loadRepoConfig(repoPath) {
  const canonicalRepo = canonicalizeRepoPath(repoPath);
  const configPath = join(canonicalRepo, MODULATOR_DIR_NAME, MODULATOR_CONFIG_FILE);
  if (!existsSync(configPath)) {
    return {
      ok: true,
      exists: false,
      source_path: configPath,
      repo_path: canonicalRepo,
      config: null,
      errors: [],
      issues: [],
    };
  }

  const parsed = readJsonFile(configPath);
  if (!parsed.ok) {
    return {
      ok: false,
      exists: true,
      source_path: configPath,
      repo_path: canonicalRepo,
      config: null,
      errors: [parsed.error],
      issues: [{ code: parsed.code, path: configPath, message: parsed.error }],
    };
  }

  const check = validateRepoConfig(parsed.value);
  return {
    ok: check.ok,
    exists: true,
    source_path: configPath,
    repo_path: canonicalRepo,
    config: check.ok ? parsed.value : null,
    errors: check.errors,
    issues: check.issues,
  };
}

function normalizeShorthandRulesPayload(raw, repoPath) {
  if (Array.isArray(raw)) {
    return {
      ok: true,
      pack: {
        schema_version: SCHEMA_VERSIONS.RULE_PACK,
        pack_id: slugifyRepoName(repoPath, 'rules'),
        layer: 'team',
        version: '0.1.0',
        owner: 'repository',
        rules: raw,
      },
    };
  }

  if (!isPlainObject(raw)) {
    return { ok: false, error: 'Expected JSON object or array of rules in .modulator/rules.json' };
  }

  // Already a full RulePack envelope
  if (Object.hasOwn(raw, 'schema_version') || Object.hasOwn(raw, 'layer')) {
    return { ok: true, pack: raw };
  }

  for (const key of Object.keys(raw)) {
    if (!SHORTHAND_RULES_ALLOWED_KEYS.has(key)) {
      return {
        ok: false,
        error: `Unknown key "${key}" in shorthand .modulator/rules.json`,
      };
    }
  }

  const packId = typeof raw.pack_id === 'string' && RE_SLUG.test(raw.pack_id)
    ? raw.pack_id
    : slugifyRepoName(repoPath, 'rules');
  const version = typeof raw.version === 'string' && RE_SEMVER.test(raw.version)
    ? raw.version
    : '0.1.0';

  const wrapped = {
    schema_version: SCHEMA_VERSIONS.RULE_PACK,
    pack_id: packId,
    layer: 'team',
    version,
    owner: typeof raw.owner === 'string' && raw.owner.trim() ? raw.owner.trim() : 'repository',
    ...(raw.description !== undefined ? { description: raw.description } : {}),
    ...(raw.digest !== undefined ? { digest: raw.digest } : {}),
    ...(raw.disabled_rules !== undefined ? { disabled_rules: raw.disabled_rules } : {}),
    rules: raw.rules ?? [],
  };
  return { ok: true, pack: wrapped };
}

/**
 * Load a single declarative rule pack JSON file, compute and verify its canonical SHA-256 digest,
 * check security boundaries, and optionally run structural schema validation.
 *
 * @param {string} filePath
 * @param {{
 *   expectedLayer?: 'universal' | 'stack' | 'team',
 *   sourceKind?: 'bundled_universal' | 'bundled_stack' | 'repo_team' | 'explicit',
 *   repoPath?: string | null,
 *   allowShorthandRules?: boolean,
 *   verifyDigest?: boolean,
 *   validateSchema?: boolean,
 *   registry?: import('../contracts/types.mjs').RegistryInterface,
 * }} [options]
 */
export function loadPackFile(filePath, options = {}) {
  const absPath = resolve(filePath);
  const parsed = readJsonFile(absPath);
  if (!parsed.ok) {
    return {
      ok: false,
      loaded: null,
      errors: [parsed.error],
      issues: [{ code: parsed.code, path: absPath, message: parsed.error }],
    };
  }

  let packObj = parsed.value;
  if (options.allowShorthandRules && options.repoPath) {
    const norm = normalizeShorthandRulesPayload(packObj, options.repoPath);
    if (!norm.ok) {
      return {
        ok: false,
        loaded: null,
        errors: [norm.error],
        issues: [{ code: CONTRACT_ERROR_CODES.UNKNOWN_KEY, path: absPath, message: norm.error }],
      };
    }
    packObj = norm.pack;
  }

  if (!isPlainObject(packObj)) {
    const msg = `${absPath}: expected plain rule pack JSON object`;
    return {
      ok: false,
      loaded: null,
      errors: [msg],
      issues: [{ code: CONTRACT_ERROR_CODES.INVALID_TYPE, path: absPath, message: msg }],
    };
  }

  const issues = [];
  const privCheck = assertPackNoPrivilegeExpansion(packObj);
  issues.push(...privCheck.issues);

  const computedDigest = computePackDigest(packObj);
  const declaredDigest = typeof packObj.digest === 'string' ? packObj.digest : null;

  if (options.verifyDigest !== false && declaredDigest !== null && declaredDigest !== computedDigest) {
    issues.push({
      code: CONTRACT_ERROR_CODES.INVALID_DIGEST,
      path: `${absPath}:pack.digest`,
      message: `${absPath}: pack digest mismatch (declared ${declaredDigest}, computed ${computedDigest})`,
    });
  }

  if (options.expectedLayer && PACK_LAYER_SET.has(options.expectedLayer) && packObj.layer !== options.expectedLayer) {
    issues.push({
      code: CONTRACT_ERROR_CODES.LAYER_MISMATCH,
      path: `${absPath}:pack.layer`,
      message: `${absPath}: expected pack layer "${options.expectedLayer}", found "${packObj.layer}"`,
    });
  }

  if (options.validateSchema !== false) {
    const schemaRes = validateRulePack(packObj, {
      registry: options.registry,
      verifyDigest: options.verifyDigest !== false,
    });
    for (const iss of schemaRes.issues) {
      // Avoid duplicating INVALID_DIGEST if already recorded above
      if (iss.code === CONTRACT_ERROR_CODES.INVALID_DIGEST && issues.some((x) => x.code === CONTRACT_ERROR_CODES.INVALID_DIGEST)) {
        continue;
      }
      issues.push({ ...iss, path: `${absPath}:${iss.path}` });
    }
  }

  const loaded = {
    pack: packObj,
    pack_id: typeof packObj.pack_id === 'string' ? packObj.pack_id : basename(absPath, '.json'),
    layer: typeof packObj.layer === 'string' ? packObj.layer : (options.expectedLayer ?? 'team'),
    version: typeof packObj.version === 'string' ? packObj.version : '0.0.0',
    digest: computedDigest,
    declared_digest: declaredDigest,
    source_path: absPath,
    source_kind: options.sourceKind ?? 'explicit',
    repo_path: options.repoPath ? canonicalizeRepoPath(options.repoPath) : null,
  };

  return {
    ok: issues.length === 0,
    loaded,
    errors: issues.map((i) => i.message),
    issues,
  };
}

function findPackFilesInTarget(targetBasePath, rootDir) {
  const candidates = [];

  const asJsonFile = `${targetBasePath}.json`;
  if (existsSync(asJsonFile) && statSync(asJsonFile).isFile()) {
    if (!isInsideRoot(asJsonFile, rootDir)) {
      throw new Error(`Refused path escape outside packs directory: ${asJsonFile}`);
    }
    candidates.push(resolve(asJsonFile));
  }

  if (existsSync(targetBasePath) && statSync(targetBasePath).isDirectory()) {
    if (!isInsideRoot(targetBasePath, rootDir)) {
      throw new Error(`Refused path escape outside packs directory: ${targetBasePath}`);
    }
    const packJson = join(targetBasePath, 'pack.json');
    if (existsSync(packJson) && statSync(packJson).isFile()) {
      candidates.push(resolve(packJson));
    } else {
      const entries = readdirSync(targetBasePath)
        .filter((f) => f.endsWith('.json'))
        .sort();
      for (const file of entries) {
        const full = resolve(targetBasePath, file);
        if (statSync(full).isFile() && isInsideRoot(full, rootDir)) {
          candidates.push(full);
        }
      }
    }
  }

  return candidates;
}

/**
 * Load bundled `packs/universal` and requested `packs/stack/<name>` packs.
 * Protects against path traversal on stack names.
 */
export function loadBundledPacks({
  packsDir = DEFAULT_BUNDLED_PACKS_DIR,
  stacks = [],
  includeUniversal = true,
  requireUniversal = false,
  registry = undefined,
} = {}) {
  const rootDir = resolve(packsDir);
  const packs = [];
  const errors = [];
  const issues = [];

  if (includeUniversal) {
    const universalBase = resolve(rootDir, 'universal');
    const files = findPackFilesInTarget(universalBase, rootDir);
    if (files.length === 0 && requireUniversal) {
      const msg = `Universal pack not found under ${universalBase}`;
      errors.push(msg);
      issues.push({ code: 'PACK_NOT_FOUND', path: universalBase, message: msg });
    }
    for (const file of files) {
      const res = loadPackFile(file, {
        expectedLayer: 'universal',
        sourceKind: 'bundled_universal',
        registry,
      });
      if (res.ok && res.loaded) {
        packs.push(res.loaded);
      } else {
        errors.push(...res.errors);
        issues.push(...res.issues);
      }
    }
  }

  const stackList = Array.isArray(stacks) ? stacks : [];
  for (const stackName of stackList) {
    if (typeof stackName !== 'string' || !RE_STACK_NAME.test(stackName)) {
      const msg = `Invalid stack pack name ${JSON.stringify(stackName)}: must match ${RE_STACK_NAME}`;
      errors.push(msg);
      issues.push({ code: CONTRACT_ERROR_CODES.INVALID_FORMAT, path: `stacks.${stackName}`, message: msg });
      continue;
    }

    const stackBase = resolve(rootDir, 'stack', stackName);
    if (!isInsideRoot(stackBase, rootDir)) {
      const msg = `Stack pack name "${stackName}" escapes bundled packs directory`;
      errors.push(msg);
      issues.push({ code: CONTRACT_ERROR_CODES.INVALID_FORMAT, path: `stacks.${stackName}`, message: msg });
      continue;
    }

    const files = findPackFilesInTarget(stackBase, rootDir);
    if (files.length === 0) {
      const msg = `Stack pack "${stackName}" not found under ${stackBase}`;
      errors.push(msg);
      issues.push({ code: 'PACK_NOT_FOUND', path: stackBase, message: msg });
      continue;
    }

    for (const file of files) {
      const res = loadPackFile(file, {
        expectedLayer: 'stack',
        sourceKind: 'bundled_stack',
        registry,
      });
      if (res.ok && res.loaded) {
        packs.push(res.loaded);
      } else {
        errors.push(...res.errors);
        issues.push(...res.issues);
      }
    }
  }

  return {
    ok: issues.length === 0,
    packs,
    errors,
    issues,
  };
}

/**
 * Load repository-local agent-neutral `.modulator/` artifacts:
 * - `.modulator/config.json`
 * - `.modulator/pack.json`
 * - `.modulator/rules.json`
 *
 * Team packs are returned with computed SHA-256 digests and canonical repo path so
 * the resolver and trust store can verify approval fail-closed before activation.
 */
export function loadRepoModulatorDir(repoPath, options = {}) {
  const canonicalRepo = canonicalizeRepoPath(repoPath);
  const modDir = join(canonicalRepo, MODULATOR_DIR_NAME);
  const configResult = loadRepoConfig(canonicalRepo);

  const packs = [];
  const errors = [...configResult.errors];
  const issues = [...configResult.issues];

  const packPath = join(modDir, MODULATOR_PACK_FILE);
  if (existsSync(packPath) && statSync(packPath).isFile()) {
    const res = loadPackFile(packPath, {
      expectedLayer: 'team',
      sourceKind: 'repo_team',
      repoPath: canonicalRepo,
      verifyDigest: options.verifyDigest !== false,
      validateSchema: options.validateSchema !== false,
      registry: options.registry,
    });
    if (res.loaded) {
      // Preserve loaded descriptor even on digest mismatch if caller wants resolver/trust-store to audit it
      if (res.ok || options.includeFailedTeamPacks) {
        packs.push({ ...res.loaded, load_errors: res.errors, load_issues: res.issues });
      }
    }
    if (!res.ok) {
      errors.push(...res.errors);
      issues.push(...res.issues);
    }
  }

  const rulesPath = join(modDir, MODULATOR_RULES_FILE);
  if (existsSync(rulesPath) && statSync(rulesPath).isFile()) {
    const res = loadPackFile(rulesPath, {
      expectedLayer: 'team',
      sourceKind: 'repo_team',
      repoPath: canonicalRepo,
      allowShorthandRules: true,
      verifyDigest: options.verifyDigest !== false,
      validateSchema: options.validateSchema !== false,
      registry: options.registry,
    });
    if (res.loaded) {
      if (res.ok || options.includeFailedTeamPacks) {
        packs.push({ ...res.loaded, load_errors: res.errors, load_issues: res.issues });
      }
    }
    if (!res.ok) {
      errors.push(...res.errors);
      issues.push(...res.issues);
    }
  }

  return {
    ok: issues.length === 0,
    repo_path: canonicalRepo,
    modulator_dir: modDir,
    config: configResult.config,
    config_path: configResult.exists ? configResult.source_path : null,
    packs,
    errors,
    issues,
  };
}

/**
 * Discover and load all packs for a session:
 * bundled `universal`, requested/configured `stack` packs, repository `.modulator/` packs,
 * and optional explicit extra pack paths.
 */
export function discoverPacks({
  packsDir = DEFAULT_BUNDLED_PACKS_DIR,
  repoPath = null,
  stacks = [],
  includeUniversal,
  requireUniversal = false,
  extraPackPaths = [],
  registry = undefined,
  includeFailedTeamPacks = false,
} = {}) {
  let repoResult = null;
  const errors = [];
  const issues = [];
  const allPacks = [];

  if (repoPath) {
    repoResult = loadRepoModulatorDir(repoPath, {
      registry,
      includeFailedTeamPacks,
    });
    errors.push(...repoResult.errors);
    issues.push(...repoResult.issues);
  }

  const effectiveIncludeUniversal =
    includeUniversal !== undefined
      ? includeUniversal
      : (repoResult?.config?.use_universal ?? true);

  const mergedStacks = [
    ...new Set([
      ...(Array.isArray(repoResult?.config?.stacks) ? repoResult.config.stacks : []),
      ...(Array.isArray(stacks) ? stacks : []),
    ]),
  ];

  const bundled = loadBundledPacks({
    packsDir,
    stacks: mergedStacks,
    includeUniversal: effectiveIncludeUniversal,
    requireUniversal,
    registry,
  });
  allPacks.push(...bundled.packs);
  errors.push(...bundled.errors);
  issues.push(...bundled.issues);

  if (repoResult) {
    allPacks.push(...repoResult.packs);
  }

  for (const extraPath of extraPackPaths) {
    const res = loadPackFile(extraPath, {
      sourceKind: 'explicit',
      repoPath,
      registry,
    });
    if (res.ok && res.loaded) {
      allPacks.push(res.loaded);
    } else {
      errors.push(...res.errors);
      issues.push(...res.issues);
    }
  }

  return {
    ok: issues.length === 0,
    repo_path: repoResult?.repo_path ?? (repoPath ? canonicalizeRepoPath(repoPath) : null),
    config: repoResult?.config ?? null,
    config_path: repoResult?.config_path ?? null,
    packs: allPacks,
    errors,
    issues,
  };
}
