#!/usr/bin/env node
// Pure-ESM CLI for Pi Modulator v2 (`pi-modulator`).
// Subcommands:
//   explain   — Show active, overridden, disabled, and rejected rules with origins.
//   trust     — Manage `.modulator/` repository pack SHA-256 approvals (approve|revoke|list|check).
//   replay    — Replay an event trace, Pi JSONL transcript, or PG17 report through the v2 engine.
//   scorecard — Compute per-rule funnel & cost scorecard from local JSONL/JSON records.
//   records   — Privacy data-flow disclosure, explicit retention pruning, and opt-in redacted export.

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { canonicalizeRepoPath, checkStoreFile, isPathInsideDir, writeFileAtomic } from '../packs/local-files.mjs';
import { buildPiAdapterCapabilities } from '../adapters/pi/index.mjs';
import {
  SCHEMA_VERSIONS,
  validateEvent,
  validateRecord,
} from '../contracts/index.mjs';
import { createEngine } from '../core/index.mjs';
import { createDefaultRegistry } from '../detectors/index.mjs';
import {
  computeScorecard,
  renderScorecardMarkdown,
  renderScorecardText,
} from '../eval/index.mjs';
import {
  DEFAULT_BUNDLED_PACKS_DIR,
  createRecordStore,
  createTrustStore,
  defaultRecordsDir,
  defaultStateDir,
  discoverPacks,
  enginePackOptions,
  formatExplain,
  loadPackFile,
  loadRepoModulatorDir,
  resolvePacks,
} from '../packs/index.mjs';
import {
  importPg17Report,
  importPiJsonl,
  replayTrace,
  verifyReplayDeterminism,
} from '../replay/index.mjs';

const HELP_TEXT = `pi-modulator — Pi Modulator v2 CLI

Usage:
  pi-modulator <command> [subcommand] [options]

Commands:
  explain [options]
      Show resolved active, overridden, disabled, and rejected rules with pack origins.
      Options:
        --repo <path>          Repository path (default: cwd)
        --model <id>           Model ID for model-condition matching
        --stack <a,b>          Comma-separated stack packs (repeatable)
        --pack <path>          Explicit extra rule pack JSON path (repeatable)
        --no-universal         Exclude bundled universal pack
        --packs-dir <path>     Override bundled packs directory
        --full-digest          Show full SHA-256 digests
        --trust-store <path>   Override trust store file path
        --state-dir <path>     Override out-of-repo state directory
        --json                 Emit structured JSON output

  trust <approve|revoke|list|check> [options]
      Manage repository .modulator/ pack SHA-256 approvals (fail-closed by default).
      Subcommands:
        approve [pack-id|path] Approve discovered .modulator/ pack(s) for --repo
        revoke <pack-id>       Revoke approval for a pack in --repo (or --all)
        list                   List stored approvals (filter with --repo, --include-revoked)
        check                  Verify .modulator/ team packs in --repo (exit 1 if unapproved)
      Options:
        --repo <path>          Repository path (default: cwd)
        --pack-id <id>         Target pack ID
        --pack <path>          Explicit pack JSON file path
        --reason <text>        Reason for revocation
        --approved-by <name>   Approver identity (default: cli)
        --include-revoked      Include revoked entries in list
        --all                  Revoke all approved packs for --repo
        --trust-store <path>   Override trust store file path
        --state-dir <path>     Override out-of-repo state directory
        --json                 Emit structured JSON output

  replay <input-path> [options]
      Deterministically replay a v2 event trace, Pi JSONL transcript, or PG17 HTML/JSON report
      through the real v2 decision engine.
      Options:
        --repo <path>          Repository path for pack discovery (optional)
        --stack <a,b>          Comma-separated stack packs (repeatable)
        --pack <path>          Explicit rule pack JSON path (repeatable)
        --no-universal         Exclude bundled universal pack
        --packs-dir <path>     Override bundled packs directory
        --run <label|index>    Select a specific run from a multi-run PG17 report
        --verify-determinism   Run replay twice and assert byte-for-byte digest identity
        --scorecard            Include per-rule scorecard in output
        --out <path>           Write replayed InterventionRecords JSONL to local file
        --trust-store <path>   Override trust store file path
        --state-dir <path>     Override out-of-repo state directory
        --json                 Emit structured JSON output

  scorecard [records-path] [options]
      Compute per-rule funnel, response, byte, and cost scorecard from InterventionRecords.
      Reads a JSONL file, JSON file, directory of session JSONL files, or local record store.
      Options:
        --records-dir <path>   Read from local records directory when no path is given
        --state-dir <path>     Override out-of-repo state directory
        --markdown             Render Markdown tables
        --show-zero-suppressions Include zero-count suppression rows
        --json                 Emit structured JSON output

  records <data-flow|prune|export> [options]
      Inspect local storage vs provider inference boundaries, prune records, or export with opt-in.
      Prune and export operate on the whole records directory across repositories.
      --repo checks the storage location only. Use --session to narrow an export.
      Subcommands:
        data-flow              Show local storage vs model-provider inference boundary disclosure
        prune                  Explicitly prune stored records (--max-age-days and/or --max-records)
        export                 Explicitly opt-in export (--opt-in required) with secret redaction
      Options:
        --repo <path>          Repository path (default: cwd)
        --state-dir <path>     Override out-of-repo state directory
        --records-dir <path>   Override PI_MODULATOR_RECORDS_DIR or the default records directory
        --local-only           Report local-only mode in data-flow
        --provider <name>      Configured model provider name for data-flow
        --model <id>           Configured model ID for data-flow
        --mode <active|silent|off> Run mode for data-flow (default: active)
        --max-age-days <n>     Prune records older than N days
        --max-records <n>      Retain at most N newest records
        --opt-in               Required explicit opt-in flag for records export
        --out <path>           Local output file path for records export
        --session <id>         Filter export to a single session ID
        --format <jsonl|json>  Export format (default: jsonl)
        --no-redact            Disable secret redaction on export (still local-only)
        --keep-file-excerpts   Keep file/rewrite excerpts on redacted export
        --json                 Emit structured JSON output
`;

const BOOLEAN_FLAGS = new Set([
  'help', 'json', 'no-universal', 'full-digest', 'include-revoked', 'all', 'verify-determinism',
  'scorecard', 'markdown', 'show-zero-suppressions', 'local-only', 'opt-in', 'no-redact', 'keep-file-excerpts',
]);

// A typo in a filter must never broaden approval, export or deletion.
const packFlags = ['stack', 'pack', 'no-universal', 'packs-dir', 'trust-store'];
const recordFlags = ['records-dir', 'local-only', 'provider', 'model', 'mode'];
const commands = {
  explain: [1, ...packFlags, 'full-digest', 'model'],
  replay: [2, ...packFlags, 'run', 'verify-determinism', 'scorecard', 'out'],
  scorecard: [2, 'records-dir', 'markdown', 'show-zero-suppressions'],
  'trust approve': [3, 'trust-store', 'pack', 'pack-id', 'approved-by'],
  'trust check': [3, 'trust-store', 'pack', 'pack-id'],
  'trust revoke': [3, 'trust-store', 'pack-id', 'reason', 'approved-by', 'all'],
  'trust list': [2, 'trust-store', 'include-revoked'],
  'records data-flow': [2, ...recordFlags, 'opt-in'],
  'records prune': [2, 'records-dir', 'max-age-days', 'max-records'],
  'records export': [2, ...recordFlags, 'opt-in', 'out', 'session', 'format', 'no-redact', 'keep-file-excerpts'],
};
const commonFlags = ['help', 'json', 'repo', 'state-dir'];
const options = Object.fromEntries([...commonFlags, ...Object.values(commands).flatMap(([, ...names]) => names)]
  .map(name => [name, {
    type: BOOLEAN_FLAGS.has(name) ? 'boolean' : 'string',
    multiple: name === 'stack' || name === 'pack',
    ...(name === 'help' ? { short: 'h' } : {}),
  }]));

function parseCliArgs(argv) {
  const { positionals, values: flags, tokens } = parseArgs({ args: argv, options, allowPositionals: true, tokens: true });
  const seenFlags = new Set();
  const [command, sub, target] = positionals;
  const key = ['trust', 'records'].includes(command) ? `${command} ${sub}` : command;
  if (flags.help || !Object.hasOwn(commands, key)) return { positionals, flags, seenFlags };

  const [count, ...allowed] = commands[key];
  if (positionals.length > count) throw new Error(`Unexpected argument for ${key}: ${positionals[count]}`);
  for (const { kind, name, value } of tokens) {
    if (kind !== 'option') continue;
    if (!commonFlags.includes(name) && !allowed.includes(name)) throw new Error(`Invalid option for ${key}: --${name}`);
    if (!options[name].multiple && seenFlags.has(name)) throw new Error(`Duplicate option --${name}`);
    if (typeof value === 'string' && !value.trim()) throw new Error(`Flag --${name} requires a non-empty value`);
    seenFlags.add(name);
  }

  if (command === 'trust' && [target, flags.pack, flags['pack-id'], flags.all].filter(Boolean).length > 1) {
    throw new Error('Choose one trust target by ID, path or --all');
  }
  if (command === 'trust' && target !== undefined && !target.trim()) throw new Error('Empty trust target');
  if (flags.format && !['json', 'jsonl'].includes(flags.format)) throw new Error('Expected --format json or jsonl');
  if (flags.mode && !['active', 'silent', 'off'].includes(flags.mode)) throw new Error('Invalid --mode');
  return { positionals, flags, seenFlags };
}

function parseStacks(rawStacks) {
  const list = [];
  const items = Array.isArray(rawStacks) ? rawStacks : rawStacks ? [rawStacks] : [];
  for (const item of items) {
    for (const part of String(item).split(',')) {
      const trimmed = part.trim();
      if (trimmed) list.push(trimmed);
    }
  }
  return [...new Set(list)];
}

function resolveStateDir(flags) {
  if (typeof flags['state-dir'] === 'string' && flags['state-dir'].trim()) {
    return resolve(flags['state-dir'].trim());
  }
  if (typeof process.env.PI_MODULATOR_STATE_DIR === 'string' && process.env.PI_MODULATOR_STATE_DIR.trim()) {
    return resolve(process.env.PI_MODULATOR_STATE_DIR.trim());
  }
  return defaultStateDir();
}

function resolveTrustStorePath(flags) {
  if (typeof flags['trust-store'] === 'string' && flags['trust-store'].trim()) {
    return resolve(flags['trust-store'].trim());
  }
  if (typeof process.env.PI_MODULATOR_TRUST_STORE === 'string' && process.env.PI_MODULATOR_TRUST_STORE.trim()) {
    return resolve(process.env.PI_MODULATOR_TRUST_STORE.trim());
  }
  return undefined;
}

function makeTrustStore(flags) {
  const stateDir = resolveStateDir(flags);
  const storePath = resolveTrustStorePath(flags);
  return createTrustStore({ storePath, stateDir });
}

function resolveRecordsDir(flags, stateDir) {
  const dir = flags['records-dir'] ?? process.env.PI_MODULATOR_RECORDS_DIR?.trim();
  return dir ? resolve(dir) : defaultRecordsDir(stateDir);
}

function makeRecordStore(flags, repoPath) {
  const stateDir = resolveStateDir(flags);
  const recordsDir = resolveRecordsDir(flags, stateDir);
  return createRecordStore({
    stateDir,
    recordsDir,
    repoPath,
    localOnly: Boolean(flags['local-only']),
    provider: typeof flags.provider === 'string' ? flags.provider : null,
    model: typeof flags.model === 'string' ? flags.model : null,
    mode: typeof flags.mode === 'string' ? flags.mode : 'active',
  });
}

function cmdExplain(flags, io) {
  const repoPath = resolve(flags.repo ?? process.cwd());
  const stacks = parseStacks(flags.stack);
  const extraPackPaths = (flags.pack ?? []).map((p) => resolve(p));
  const includeUniversal = flags['no-universal'] ? false : undefined;
  const packsDir = flags['packs-dir'] ? resolve(flags['packs-dir']) : DEFAULT_BUNDLED_PACKS_DIR;
  const model = typeof flags.model === 'string' && flags.model.trim() ? flags.model.trim() : null;

  const registry = createDefaultRegistry();
  const trustStore = makeTrustStore(flags);
  const capabilities = buildPiAdapterCapabilities();

  const discovered = discoverPacks({
    packsDir,
    repoPath,
    stacks,
    includeUniversal,
    extraPackPaths,
    registry,
    includeFailedTeamPacks: true,
  });

  const resolution = resolvePacks(discovered.packs, {
    registry,
    capabilities,
    trustStore,
    repoPath,
    interactive: false,
    disabledRules: discovered.config?.disabled_rules ?? [],
    disabledRulesSource: discovered.config_path ? '.modulator/config.json' : 'config',
    model,
    repoBudgets: discovered.config?.budgets ?? null,
  });

  const combinedErrors = [...discovered.errors, ...resolution.errors.filter((e) => !discovered.errors.includes(e))];
  const ok = discovered.ok && resolution.ok;

  if (flags.json) {
    io.stdout(
      `${JSON.stringify(
        {
          ok,
          repo_path: discovered.repo_path,
          config_path: discovered.config_path,
          explain: resolution.explainReport,
          warnings: resolution.structuredWarnings,
          errors: combinedErrors,
        },
        null,
        2,
      )}\n`,
    );
  } else {
    io.stdout(formatExplain(resolution, { fullDigest: Boolean(flags['full-digest']) }));
    if (discovered.errors.length > 0) {
      io.stderr(`Discovery errors:\n- ${discovered.errors.join('\n- ')}\n`);
    }
  }

  return ok ? 0 : 1;
}

function cmdTrust(positionals, flags, seenFlags, io) {
  const sub = positionals[0];
  if (!sub || !['approve', 'revoke', 'list', 'check'].includes(sub)) {
    io.stderr('Usage: pi-modulator trust <approve|revoke|list|check> [options]\n');
    return 2;
  }

  const repoPath = resolve(flags.repo ?? process.cwd());
  const trustStore = makeTrustStore(flags);
  const registry = createDefaultRegistry();

  if (sub === 'list') {
    const filterRepo = seenFlags.has('repo') ? repoPath : undefined;
    const entries = trustStore.list({
      repoPath: filterRepo,
      includeRevoked: Boolean(flags['include-revoked']),
    });
    if (flags.json) {
      io.stdout(`${JSON.stringify({ store_path: trustStore.storePath, entries }, null, 2)}\n`);
      return 0;
    }
    if (entries.length === 0) {
      io.stdout(`No trust store entries (${trustStore.storePath}).\n`);
      return 0;
    }
    io.stdout(`Trust Store (${trustStore.storePath}):\n`);
    for (const e of entries) {
      io.stdout(`  - [${e.status}] ${e.pack_id} @ ${e.repo_path} (${e.digest})\n`);
    }
    return 0;
  }

  if (sub === 'revoke') {
    if (flags.all) {
      const existing = trustStore.list({ repoPath, includeRevoked: false });
      const results = existing.map((e) =>
        trustStore.revoke({
          repoPath,
          packId: e.pack_id,
          reason: flags.reason ?? 'Revoked by CLI',
          revokedBy: flags['approved-by'] ?? 'cli',
        }),
      );
      if (flags.json) {
        io.stdout(`${JSON.stringify({ ok: true, revoked_count: results.filter((r) => r.revoked).length, results }, null, 2)}\n`);
      } else {
        io.stdout(`Revoked ${results.filter((r) => r.revoked).length} pack approval(s) for ${repoPath}.\n`);
      }
      return 0;
    }

    const packId = flags['pack-id'] ?? positionals[1];
    if (!packId) {
      io.stderr('Usage: pi-modulator trust revoke <pack-id> [--repo <path>] [--reason <text>]\n');
      return 2;
    }
    const res = trustStore.revoke({
      repoPath,
      packId,
      reason: flags.reason ?? 'Revoked by CLI',
      revokedBy: flags['approved-by'] ?? 'cli',
    });
    if (flags.json) {
      io.stdout(`${JSON.stringify({ ok: res.revoked, ...res }, null, 2)}\n`);
    } else if (res.revoked) {
      io.stdout(`Revoked approval for pack "${packId}" in ${res.entry.repo_path} (${res.entry.digest}).\n`);
    } else {
      io.stderr(`No approval found for pack "${packId}" in ${repoPath}.\n`);
    }
    return res.revoked ? 0 : 1;
  }

  // Load candidate team packs for `approve` and `check`
  const explicitPackPaths = (flags.pack ?? []).map((p) => resolve(p));
  const targetArg = positionals[1] ?? null;
  let candidates = [];
  const loadErrors = [];

  if (explicitPackPaths.length > 0) {
    for (const p of explicitPackPaths) {
      const loaded = loadPackFile(p, {
        expectedLayer: 'team',
        sourceKind: 'repo_team',
        repoPath,
        allowShorthandRules: p.endsWith('rules.json'),
        registry,
      });
      if (loaded.ok && loaded.loaded) candidates.push(loaded.loaded);
      else loadErrors.push(...loaded.errors);
    }
  } else if (targetArg && (targetArg.endsWith('.json') || existsSync(resolve(targetArg)))) {
    const abs = resolve(targetArg);
    const loaded = loadPackFile(abs, {
      expectedLayer: 'team',
      sourceKind: 'repo_team',
      repoPath,
      allowShorthandRules: abs.endsWith('rules.json'),
      registry,
    });
    if (loaded.ok && loaded.loaded) candidates.push(loaded.loaded);
    else loadErrors.push(...loaded.errors);
  } else {
    const repoMod = loadRepoModulatorDir(repoPath, {
      registry,
      includeFailedTeamPacks: true,
    });
    candidates = repoMod.packs;
    loadErrors.push(...repoMod.errors);
    const filterId = flags['pack-id'] ?? targetArg;
    if (filterId) {
      candidates = candidates.filter((c) => c.pack_id === filterId);
      if (!candidates.length) loadErrors.push(`No team pack with ID "${filterId}" in ${repoPath}.`);
    }
  }

  if (sub === 'approve') {
    if (loadErrors.length > 0) {
      if (flags.json) {
        io.stdout(`${JSON.stringify({ ok: false, errors: loadErrors }, null, 2)}\n`);
      } else {
        io.stderr(`Refused to approve invalid team pack:\n- ${loadErrors.join('\n- ')}\n`);
      }
      return 1;
    }
    if (candidates.length === 0) {
      const msg = `No .modulator/ team pack found in ${repoPath}.`;
      if (flags.json) io.stdout(`${JSON.stringify({ ok: false, errors: [msg] }, null, 2)}\n`);
      else io.stderr(`${msg}\n`);
      return 1;
    }
    const approved = [];
    for (const item of candidates) {
      const res = trustStore.approve({
        repoPath,
        pack: item.pack,
        sourcePath: item.source_path,
        approvedBy: flags['approved-by'] ?? 'cli',
      });
      approved.push(res);
    }
    if (flags.json) {
      io.stdout(`${JSON.stringify({ ok: true, store_path: trustStore.storePath, approved }, null, 2)}\n`);
    } else {
      for (const a of approved) {
        const tag = a.renewed ? 'renewed' : 'approved';
        io.stdout(
          `${tag}: ${a.entry.pack_id} @ ${a.entry.repo_path} (${a.entry.digest})\n`,
        );
      }
    }
    return 0;
  }

  // sub === 'check'
  const checks = candidates.map((item) =>
    trustStore.check({
      repoPath,
      pack: item.pack,
      sourcePath: item.source_path,
      interactive: false,
    }),
  );
  const allApproved = loadErrors.length === 0 && checks.every((c) => c.approved);
  if (flags.json) {
    io.stdout(
      `${JSON.stringify(
        {
          ok: allApproved,
          repo_path: repoPath,
          store_path: trustStore.storePath,
          checks: checks.map((c) => ({
            pack_id: c.pack_id,
            status: c.status,
            approved: c.approved,
            digest: c.digest,
            previous_digest: c.previous_digest,
            reason: c.reason ?? null,
          })),
          errors: loadErrors,
        },
        null,
        2,
      )}\n`,
    );
  } else {
    if (checks.length === 0 && loadErrors.length === 0) {
      io.stdout(`No .modulator/ team packs found in ${repoPath}.\n`);
    }
    for (const c of checks) {
      io.stdout(`  - [${c.status}] ${c.pack_id} (${c.digest})${c.reason ? ` — ${c.reason}` : ''}\n`);
    }
    if (loadErrors.length > 0) {
      io.stderr(`Pack load errors:\n- ${loadErrors.join('\n- ')}\n`);
    }
  }
  return allApproved ? 0 : 1;
}

function selectPg17Runs(imported, flags) {
  let selectedRuns = imported.runs;
  if (flags.run !== undefined) {
    const target = String(flags.run).trim();
    selectedRuns = imported.runs.filter(
      (r, idx) =>
        String(idx) === target ||
        r.session_id === target ||
        r.arm === target ||
        r.label === target ||
        r.metadata?.arm === target ||
        r.metadata?.label === target,
    );
    if (selectedRuns.length === 0) {
      const available = imported.runs
        .map((r, i) => `${i}:${r.label ?? r.arm ?? r.session_id}`)
        .join(', ');
      throw new Error(`No PG17 run matched --run "${target}". Available: ${available}`);
    }
  }
  return {
    sourceFormat: 'pg17-report',
    runs: selectedRuns.map((r) => ({
      label: r.label ?? r.session_id,
      events: r.events,
      warnings: r.warnings ?? [],
      metadata: r.metadata ?? {},
    })),
  };
}

function loadReplayEventsFromFile(inputPath, flags) {
  const absPath = resolve(inputPath);
  const raw = readFileSync(absPath, 'utf8');
  const trimmed = raw.trim();

  // 1. HTML PG17 report
  if (absPath.endsWith('.html') || trimmed.startsWith('<')) {
    return selectPg17Runs(importPg17Report(raw), flags);
  }

  // 2. JSON array of v2 events, { events: [...] }, or raw PG17 JSON report
  if (trimmed.startsWith('[') || (trimmed.startsWith('{') && !absPath.endsWith('.jsonl'))) {
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      parsed = null;
    }
    if (parsed !== null) {
      if (Array.isArray(parsed)) {
        return {
          sourceFormat: 'v2-events-json',
          runs: [{ label: absPath, events: parsed, warnings: [], metadata: {} }],
        };
      }
      if (Array.isArray(parsed.events)) {
        return {
          sourceFormat: 'v2-events-json',
          runs: [{ label: absPath, events: parsed.events, warnings: [], metadata: {} }],
        };
      }
      if (Array.isArray(parsed.runs)) {
        return selectPg17Runs(importPg17Report(parsed), flags);
      }
    }
  }

  // 3. JSONL: distinguish v2 ModulatorEvent JSONL vs Pi --mode json transcript JSONL
  const nonEmptyLines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (nonEmptyLines.length > 0) {
    let first = null;
    try {
      first = JSON.parse(nonEmptyLines[0]);
    } catch {
      first = null;
    }
    if (first && first.schema_version === SCHEMA_VERSIONS.EVENT) {
      const events = nonEmptyLines.map((line, idx) => {
        const ev = JSON.parse(line);
        const check = validateEvent(ev);
        if (!check.ok) {
          throw new Error(`Invalid v2 event at line ${idx + 1}: ${check.errors.join('; ')}`);
        }
        return ev;
      });
      return {
        sourceFormat: 'v2-events-jsonl',
        runs: [{ label: absPath, events, warnings: [], metadata: {} }],
      };
    }
  }

  // Preserve incomplete Pi transcripts, but don't turn arbitrary text or
  // records from another schema into a synthetic successful replay.
  const hasPiEvent = nonEmptyLines.some(line => {
    try {
      const item = JSON.parse(line);
      return item?.type === 'message_end' && typeof item.message?.role === 'string';
    } catch {
      return false;
    }
  });
  if (!hasPiEvent) throw new Error('Unrecognized replay input. Expected v2 events, Pi JSONL or a PG17 report.');
  const imported = importPiJsonl(raw);
  return {
    sourceFormat: 'pi-events-jsonl',
    runs: [
      {
        label: imported.session_id,
        events: imported.events,
        warnings: imported.warnings ?? [],
        metadata: imported.metadata ?? {},
      },
    ],
  };
}

function cmdReplay(positionals, flags, seenFlags, io) {
  const inputPath = positionals[0];
  if (!inputPath) {
    io.stderr('Usage: pi-modulator replay <input-path> [options]\n');
    return 2;
  }

  const repoPath = seenFlags.has('repo') ? resolve(flags.repo) : null;
  const stacks = parseStacks(flags.stack);
  const extraPackPaths = (flags.pack ?? []).map((p) => resolve(p));
  const includeUniversal = flags['no-universal'] ? false : undefined;
  const packsDir = flags['packs-dir'] ? resolve(flags['packs-dir']) : DEFAULT_BUNDLED_PACKS_DIR;

  const registry = createDefaultRegistry();
  const trustStore = makeTrustStore(flags);
  const capabilities = buildPiAdapterCapabilities();

  const discovered = discoverPacks({
    packsDir,
    repoPath,
    stacks,
    includeUniversal,
    extraPackPaths,
    registry,
    includeFailedTeamPacks: true,
  });
  const resolution = resolvePacks(discovered.packs, {
    registry,
    capabilities,
    trustStore,
    repoPath,
    interactive: false,
    disabledRules: discovered.config?.disabled_rules ?? [],
    repoBudgets: discovered.config?.budgets ?? null,
  });

  if (!discovered.ok || !resolution.ok) {
    const errors = [...new Set([...discovered.errors, ...resolution.errors])];
    if (flags.json) {
      io.stdout(`${JSON.stringify({ ok: false, errors, warnings: resolution.warnings }, null, 2)}\n`);
    } else {
      io.stderr(`Pack resolution failed:\n- ${errors.join('\n- ')}\n`);
    }
    return 1;
  }

  const effectiveCaps = {
    ...capabilities,
    budgets: resolution.effectiveBudgets.effective,
  };
  const packOptions = enginePackOptions(discovered, resolution);

  const loadedInput = loadReplayEventsFromFile(inputPath, flags);
  if (!loadedInput.runs.length || loadedInput.runs.some(run => !run.events.length)) {
    throw new Error('Replay requires at least one event per run.');
  }
  if (flags.run !== undefined && loadedInput.sourceFormat !== 'pg17-report') {
    throw new Error('--run requires a PG17 report.');
  }
  const runResults = [];
  const allRecords = [];

  for (const run of loadedInput.runs) {
    const makeFreshEngine = () =>
      createEngine({
        ...packOptions,
        registry,
        capabilities: effectiveCaps,
        mode: 'replay',
      });

    let replayResult;
    let deterministic = null;
    if (flags['verify-determinism']) {
      const det = verifyReplayDeterminism({
        events: run.events,
        createEngine: makeFreshEngine,
        runs: 2,
      });
      deterministic = det.deterministic;
      replayResult = det.result ?? det.baseline;
      if (!det.deterministic) {
        throw new Error(`Replay determinism check failed for ${run.label}: digests ${det.digests.join(' vs ')}`);
      }
    } else {
      replayResult = replayTrace({
        events: run.events,
        engine: makeFreshEngine(),
      });
    }

    allRecords.push(...replayResult.records);
    runResults.push({
      label: run.label,
      event_count: replayResult.event_count,
      session_ids: replayResult.session_ids,
      decisions_count: replayResult.decisions.length,
      selected_actions_count: replayResult.records.filter((r) => r.decision?.status === 'selected').length,
      records_count: replayResult.records.length,
      digest: replayResult.digest,
      deterministic,
      trace: replayResult.trace,
      import_warnings: run.warnings,
    });
  }

  const scorecard = flags.scorecard ? computeScorecard(allRecords) : null;

  if (typeof flags.out === 'string' && flags.out.trim()) {
    const outPath = resolve(flags.out.trim());
    checkStoreFile(outPath);
    if (canonicalizeRepoPath(outPath) === canonicalizeRepoPath(inputPath) ||
        isPathInsideDir(outPath, resolveRecordsDir(flags, resolveStateDir(flags)))) {
      throw new Error('Choose a replay destination separate from the input and the live record store.');
    }
    const body = allRecords.map((r) => JSON.stringify(r)).join('\n') + (allRecords.length ? '\n' : '');
    writeFileAtomic(outPath, body);
  }

  if (flags.json) {
    io.stdout(
      `${JSON.stringify(
        {
          ok: true,
          source_format: loadedInput.sourceFormat,
          warnings: resolution.warnings,
          runs: runResults,
          records_count: allRecords.length,
          ...(scorecard ? { scorecard } : {}),
        },
        null,
        2,
      )}\n`,
    );
  } else {
    io.stdout(`Pi Modulator v2 Replay (${loadedInput.sourceFormat})\n`);
    for (const r of runResults) {
      const detStr = r.deterministic === true ? ' [deterministic]' : '';
      const incStr = r.trace.incomplete ? ` [incomplete: ${r.trace.incomplete_reasons.join(', ')}]` : '';
      io.stdout(
        `  - ${r.label}: ${r.event_count} events, ${r.selected_actions_count} proposed actions, ${r.records_count} records, digest=${r.digest.slice(0, 19)}...${detStr}${incStr}\n`,
      );
    }
    if (resolution.warnings.length > 0) {
      io.stdout(`Warnings:\n${resolution.warnings.map((w) => `  ! ${w}`).join('\n')}\n`);
    }
    if (scorecard) {
      io.stdout('\n');
      io.stdout(renderScorecardText(scorecard));
    }
  }

  return 0;
}

function readRecordsFromPath(targetPath) {
  const abs = resolve(targetPath);
  const st = statSync(abs);

  if (st.isDirectory()) {
    const files = readdirSync(abs)
      .filter((f) => f.endsWith('.jsonl'))
      .sort()
      .map((f) => join(abs, f));
    const records = [];
    for (const file of files) {
      records.push(...readRecordsFromPath(file));
    }
    return records;
  }

  const raw = readFileSync(abs, 'utf8').trim();
  if (!raw) return [];

  if (abs.endsWith('.json') && !abs.endsWith('.jsonl')) {
    const parsed = JSON.parse(raw);
    const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.records) ? parsed.records : null;
    if (!arr) throw new Error(`${abs}: expected JSON array or { records: [...] }`);
    return arr;
  }

  const records = [];
  for (const [idx, line] of raw.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch (err) {
      throw new Error(`Invalid JSON at ${abs}:${idx + 1}: ${err.message}`);
    }
    const check = validateRecord(parsed);
    if (!check.ok) {
      throw new Error(`Invalid record at ${abs}:${idx + 1}: ${check.errors.join('; ')}`);
    }
    records.push(parsed);
  }
  return records;
}

function cmdScorecard(positionals, flags, io) {
  let records;
  if (positionals[0]) {
    records = readRecordsFromPath(positionals[0]);
  } else {
    const repoPath = resolve(flags.repo ?? process.cwd());
    const store = makeRecordStore(flags, repoPath);
    records = store.readAll();
  }

  const scorecard = computeScorecard(records);
  const showZeroSuppressions = Boolean(flags['show-zero-suppressions']);

  if (flags.json) {
    io.stdout(`${JSON.stringify(scorecard, null, 2)}\n`);
  } else if (flags.markdown) {
    io.stdout(renderScorecardMarkdown(scorecard, { showZeroSuppressions }));
  } else {
    io.stdout(renderScorecardText(scorecard, { showZeroSuppressions }));
  }
  return 0;
}

function cmdRecords(positionals, flags, io) {
  const sub = positionals[0];
  if (!sub || !['data-flow', 'prune', 'export'].includes(sub)) {
    io.stderr('Usage: pi-modulator records <data-flow|prune|export> [options]\n');
    return 2;
  }

  const repoPath = resolve(flags.repo ?? process.cwd());
  const store = makeRecordStore(flags, repoPath);

  if (sub === 'data-flow') {
    const info = store.describeDataFlow({
      localOnly: Boolean(flags['local-only']),
      provider: typeof flags.provider === 'string' ? flags.provider : null,
      model: typeof flags.model === 'string' ? flags.model : null,
      mode: typeof flags.mode === 'string' ? flags.mode : 'active',
      exportOptIn: Boolean(flags['opt-in']),
    });
    if (flags.json) {
      io.stdout(`${JSON.stringify(info, null, 2)}\n`);
    } else {
      const lines = [
        'Pi Modulator Data-Flow & Privacy Disclosure',
        `Mode: ${info.mode} (local_only=${info.local_only})`,
        '',
        'Local Storage (strictly on disk, outside repo checkout):',
        `  state_dir: ${info.local_storage.state_dir}`,
        `  records_dir: ${info.local_storage.records_dir}`,
        `  outside_repo_checkout: ${info.local_storage.outside_repo_checkout}`,
        `  network_telemetry: ${info.local_storage.network_telemetry}`,
        `  export_policy: ${info.local_storage.export_policy}`,
        '',
        'Model Provider Inference (distinct from local storage):',
        `  provider: ${info.model_provider_inference.provider}`,
        `  sends_to_configured_provider: ${info.model_provider_inference.sends_to_configured_provider}`,
        ...(info.model_provider_inference.content_reaching_provider.length > 0
          ? [`  content_reaching_provider: ${info.model_provider_inference.content_reaching_provider.join('; ')}`]
          : []),
        `  note: ${info.model_provider_inference.note}`,
        '',
        'Redaction & Replay:',
        `  ${info.redaction_and_replay.disclosure}`,
      ];
      io.stdout(`${lines.join('\n')}\n`);
    }
    return 0;
  }

  if (sub === 'prune') {
    const maxAgeDays = flags['max-age-days'] !== undefined ? Number(flags['max-age-days']) : null;
    const maxRecords = flags['max-records'] !== undefined ? Number(flags['max-records']) : null;
    if (maxAgeDays === null && maxRecords === null) {
      io.stderr('Usage: pi-modulator records prune --max-age-days <n> [--max-records <n>]\n');
      return 2;
    }
    const res = store.prune({ maxAgeDays, maxRecords });
    if (flags.json) {
      io.stdout(`${JSON.stringify({ ok: true, ...res }, null, 2)}\n`);
    } else {
      io.stdout(
        `Pruned ${res.removed_count} record(s); retained ${res.retained_count} record(s).` +
          (res.cutoff_timestamp ? ` (cutoff: ${res.cutoff_timestamp})` : '') +
          '\n',
      );
    }
    return 0;
  }

  // sub === 'export'
  const optIn = Boolean(flags['opt-in']);
  const outputPath = flags.out ?? null;
  const sessionId = typeof flags.session === 'string' && flags.session.trim() ? flags.session.trim() : null;
  const redact = !flags['no-redact'];
  const stripFileExcerpts = !flags['keep-file-excerpts'];
  const format = flags.format === 'json' ? 'json' : 'jsonl';

  const res = store.exportRecords({
    optIn,
    outputPath,
    sessionId,
    redact,
    stripFileExcerpts,
    format,
  });

  if (flags.json) {
    io.stdout(`${JSON.stringify({ ok: true, manifest: res.manifest, record_count: res.records.length }, null, 2)}\n`);
  } else {
    io.stdout(
      `Exported ${res.manifest.record_count} record(s)` +
        (res.manifest.output_path ? ` to ${res.manifest.output_path}` : ' (in-memory; pass --out <path> to write file)') +
        `\nredacted=${res.manifest.redacted}, replayable=${res.manifest.replayable}\n` +
        `${res.manifest.replay_disclosure}\n`,
    );
  }
  return 0;
}

/**
 * Execute the Pi Modulator v2 CLI programmatically or from argv.
 *
 * @param {string[]} argv Arguments after `node src/cli/modulator.mjs`
 * @param {{ stdout?: (s: string) => void, stderr?: (s: string) => void }} [io]
 * @returns {Promise<number>} Process exit code
 */
export async function runCli(argv = process.argv.slice(2), io = {}) {
  const out = {
    stdout: typeof io.stdout === 'function' ? io.stdout : (s) => process.stdout.write(s),
    stderr: typeof io.stderr === 'function' ? io.stderr : (s) => process.stderr.write(s),
  };

  let parsed;
  try {
    parsed = parseCliArgs(argv);
  } catch (err) {
    out.stderr(`Error: ${err.message}\n`);
    return 2;
  }

  const { positionals, flags, seenFlags } = parsed;
  const [command, ...rest] = positionals;

  if (!command || flags.help || command === 'help') {
    out.stdout(HELP_TEXT);
    return 0;
  }

  try {
    if (command === 'explain') return cmdExplain(flags, out);
    if (command === 'trust') return cmdTrust(rest, flags, seenFlags, out);
    if (command === 'replay') return cmdReplay(rest, flags, seenFlags, out);
    if (command === 'scorecard') return cmdScorecard(rest, flags, out);
    if (command === 'records') return cmdRecords(rest, flags, out);

    out.stderr(`Unknown command "${command}". Run "pi-modulator --help" for usage.\n`);
    return 2;
  } catch (err) {
    if (flags.json) {
      out.stdout(`${JSON.stringify({ ok: false, error: err?.message ?? String(err) }, null, 2)}\n`);
    } else {
      out.stderr(`Error: ${err?.message ?? String(err)}\n`);
    }
    return 1;
  }
}

// Some Node 23 and early 24 releases predate import.meta.main.
if (import.meta.main ?? (process.argv[1] && existsSync(process.argv[1]) &&
    realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))) {
  const code = await runCli(process.argv.slice(2));
  process.exitCode = code;
}
