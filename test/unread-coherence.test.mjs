import assert from 'node:assert/strict';
import test from 'node:test';
import {
  adjustReadWindowsAfterEdit,
  buildUnreadCoherenceNote,
  computeUnreadCoverage,
  recordReadWindow,
} from '../src/adapters/pi/unread-coherence.mjs';

test('buildUnreadCoherenceNote flags unread peer lifecycle methods in partially read JS classes', () => {
  const pad = Array.from({ length: 75 }, (_, i) => `  // padding ${i}`).join('\n');
  const prev = [
    'export class SessionStore {',
    '  constructor() {',
    '    this.entries = new Map();',
    '    this.version = 0;',
    '  }',
    pad,
    '  reset() {',
    '    this.entries.clear();',
    '    this.version = 0;',
    '  }',
    '  snapshot() {',
    '    return { entries: [...this.entries], version: this.version };',
    '  }',
    '}',
  ].join('\n');
  const next = prev.replace('    this.version = 0;', '    this.version = 0;\n    this.etag = null;');

  const dir = new Map();
  recordReadWindow(dir, 'src/store.mjs', 1, 15);
  adjustReadWindowsAfterEdit(dir, 'src/store.mjs', prev, next);

  const hit = buildUnreadCoherenceNote('src/store.mjs', prev, next, dir);
  assert.ok(hit);
  assert.match(hit.text, /State coherence radar/);
  assert.match(hit.text, /this\.etag/);
  assert.match(hit.text, /reset\(\)/);
  assert.match(hit.text, /snapshot\(\)/);

  // Silent when full file was read or for test files.
  const fullDir = new Map();
  recordReadWindow(fullDir, 'src/store.mjs', 1, 200);
  assert.equal(buildUnreadCoherenceNote('src/store.mjs', prev, next, fullDir), null);
  assert.equal(buildUnreadCoherenceNote('test/store.test.mjs', prev, next, dir), null);
});

test('buildUnreadCoherenceNote detects unread Elixir sibling functions sharing modified helper/attribute', () => {
  const pad = Array.from({ length: 75 }, (_, i) => `  # comment ${i}`).join('\n');
  const prev = [
    'defmodule App.Accounts do',
    '  def list_events(user, params) do',
    '    apply_filters(params)',
    '  end',
    pad,
    '  defp apply_filters(params) do',
    '    params',
    '  end',
    '  def count_events(params) do',
    '    apply_filters(params)',
    '  end',
    'end',
  ].join('\n');
  const next = prev.replace('    apply_filters(params)', '    apply_filters(params)\n    normalize_audit_scope(params)');
  const nextWithPeer = next.replace('  def count_events(params) do\n    apply_filters(params)', '  def count_events(params) do\n    normalize_audit_scope(params)');

  const dir = new Map();
  recordReadWindow(dir, 'lib/app/accounts.ex', 1, 12);
  const hit = buildUnreadCoherenceNote('lib/app/accounts.ex', prev, nextWithPeer, dir);
  assert.ok(hit);
  assert.match(hit.text, /normalize_audit_scope/);
  assert.match(hit.text, /def count_events/);
});

test('computeUnreadCoverage computes contiguous unread intervals accurately', () => {
  const cov = computeUnreadCoverage(100, [[1, 20], [50, 60]]);
  assert.deepEqual(cov.unreadRanges, [[21, 49], [61, 100]]);
  assert.equal(cov.unreadCount, 69);
});
