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

test('short JS methods cannot fill every peer slot with the next method’s mutation', () => {
  const prev = [
    'class Ledger {',
    '  charge(n) { this.total += n; }',
    '\n'.repeat(80),
    ...Array.from({ length: 5 }, (_, i) => `  band${i}(n) { return n * ${i}; }`),
    '  refund(n) { this.total -= n; }',
    '  restore(input) {',
    '    const fields = input.replace(/}/g, "").split(",");',
    ...Array.from({ length: 40 }, (_, i) => `    if (!fields[${i}]) { return; }`),
    '    this.total = Number(fields[0]);',
    '  }',
    '}',
  ].join('\n');
  const next = prev.replace('+= n', '+= Math.round(n)');
  const dir = new Map([['ledger.mjs', [[1, 4]]]]);
  const note = buildUnreadCoherenceNote('ledger.mjs', prev, next, dir);
  assert.match(note.text, /refund\(n\)/);
  assert.match(note.text, /restore\(input\)/);
  assert.doesNotMatch(note.text, /band\d/);
});

test('Python state reads stop at dedent and stay with the owning method', () => {
  const prev = [
    'class Link:',
    '    def insert(self, link):',
    '        self.next = link',
    '\n'.repeat(80),
    '    def size(self):',
    '        return 1',
    '    def unlink(self):',
    '        return self.next',
  ].join('\n');
  const next = prev.replace('= link', '= link.next');
  const dir = new Map([['link.py', [[1, 4]]]]);
  const note = buildUnreadCoherenceNote('link.py', prev, next, dir);
  assert.match(note.text, /unlink\(self\)/);
  assert.doesNotMatch(note.text, /size\(self\)/);
  recordReadWindow(dir, 'link.py', 87, 88);
  assert.equal(buildUnreadCoherenceNote('link.py', prev, next, dir), null);
});

test('Elixir one-line helpers do not inherit calls from a following declaration', () => {
  const prev = [
    'defmodule Bills do',
    '  def charge(n), do: Rates.normalize_cents(n)',
    '\n'.repeat(80),
    '  defp band(n), do: n * 2',
    '  def refund(n) do',
    '    -Rates.normalize_cents(n)',
    '  end',
    'end',
  ].join('\n');
  const next = prev.replace('normalize_cents(n)', 'normalize_cents(abs(n))');
  const note = buildUnreadCoherenceNote('bills.ex', prev, next, new Map([['bills.ex', [[1, 4]]]]));
  assert.match(note.text, /refund\(n\)/);
  assert.doesNotMatch(note.text, /band\(n\)/);
});

// Go: the agent has read only the lines around its edit.
const OWNED_PAD = Array.from({ length: 80 }, () => '// pad');
function ownedPeers(path, lines, from, to) {
  const prev = lines.join('\n');
  assert.ok(lines.includes(from), from);
  const next = prev.replace(from, to);
  const at = lines.indexOf(from) + 1;
  const note = buildUnreadCoherenceNote(path, prev, next, new Map([[path, [[at, at]]]]));
  return note ? note.text.split('\n').slice(1, -1).map((l) => l.replace(/^  - L\d+: /, '')) : [];
}

test('Go peers share a receiver field that the edit or the peer writes', () => {
  const lines = [
    'package jobs',
    'type Queue struct {',
    '\tbyID  map[string]int',
    '\tlimit int',
    '}',
    'type Cache struct {',
    '\tbyID map[string]int',
    '}',
    'func (q *Queue) Find(id string) int {',
    '\treturn q.byID[id]',
    '}',
    ...OWNED_PAD,
    'func (q *Queue) Len() int { return len(q.byID) }',
    'func (q *Queue) Cap() int { return q.limit }',
    'func (c *Cache) Reset() { c.byID = nil }',
    'func Reset(q *Queue) { q.byID = nil }',
    'func (s *Queue) Drop(id string) { delete(s.byID, id) }',
    'func (q *Queue) Bind(flags *Flags) { flags.IntVar(&q.limit, "limit") }',
    'func (q *Queue) Same(n *int) bool { return &q.limit == n }',
  ];
  assert.deepEqual(ownedPeers('jobs/queue.go', lines, '\treturn q.byID[id]', '\treturn q.byID[id] + q.limit'),
    [
      'func (s *Queue) Drop(id string) { delete(s.byID, id) } — mutates: s.byID',
      // Handing out a field's address is a write; comparing it is not.
      'func (q *Queue) Bind(flags *Flags) { flags.IntVar(&q.limit, "limit") } — mutates: q.limit',
    ]);
  // A changed field declaration counts, and still needs a writer.
  assert.deepEqual(ownedPeers('jobs/queue.go', lines, '\tbyID  map[string]int', '\tbyID  map[string]int64'),
    ['func (s *Queue) Drop(id string) { delete(s.byID, id) } — mutates: s.byID']);
  // Other languages are not taken for JavaScript.
  const java = ['class Queue {', '  Queue() { this.limit = 0; }', '  void grow() {', '    limit++;', '  }', ...OWNED_PAD,
    '  Queue(int n) { this.limit = n; }', '}'];
  assert.deepEqual(ownedPeers('Queue.java', java, '    limit++;', '    this.limit++;'), []);
});

// Each case: a read by the edit, one writer to list, and the look-alikes to leave out.
test('PHP peers share a property with the edit', () => {
  const lines = [
    '<?php',
    'class Queue {',
    '    private $byId = [];',
    '    private static $count = 0;',
    '    public function __construct() { $this->byId = []; }',
    '    public function find($id) {',
    '        return $this->byId[$id];',
    '    }',
    ...OWNED_PAD,
    '    public function drop($id) { unset($this->byId[$id]); }',
    '    public static function bump() { static::$count++; }',
    '    public function len() { return count($this->byId); }',
    '    public function copy($o) { $o->byId = 1; }',
    '}',
    'class Other { public function reset() { $this->byId = []; } }',
  ];
  assert.deepEqual(ownedPeers('src/Queue.php', lines, '        return $this->byId[$id];',
    '        return $this->byId[$id] ?? self::$count;'), [
    'public function drop($id) { unset($this->byId[$id]); } — mutates: $this->byId',
    'public static function bump() { static::$count++; } — mutates: static::$count',
  ]);
});

test('C# peers may name a field alone unless a local or initializer takes the name', () => {
  const lines = [
    'public class Queue',
    '{',
    '    private readonly Dictionary<string, int> _byId = new();',
    '    public int Limit { get; set; }',
    '    public Queue() { Limit = 0; }',
    '    public int Find(string id)',
    '    {',
    '        return _byId[id];',
    '    }',
    ...OWNED_PAD,
    '    public void Drop(string id) => _byId.Remove(id);',
    '    public void Grow() { this.Limit++; }',
    '    public int Peek() => _byId.Count + Limit;',
    '    public void Shadow(int Limit) { Limit = 2; }',
    '    public Dto Make() => new Dto { Limit = 3 };',
    '    public void Named() { Call(Limit: 2); }',
    '}',
    'public class Other { void Reset() { _byId.Clear(); } }',
  ];
  assert.deepEqual(ownedPeers('src/Queue.cs', lines, '        return _byId[id];', '        return _byId[id] + Limit;'), [
    'public void Drop(string id) => _byId.Remove(id); — mutates: _byId',
    'public void Grow() { this.Limit++; } — mutates: this.Limit',
  ]);
});

test('C++ peers cover declared and conventionally named members of one type', () => {
  const lines = [
    'class Queue {',
    '  int Find(int id) {',
    '    return by_id_[id];',
    '  }',
    '  int limit;',
    '};',
    ...OWNED_PAD,
    'void Queue::Drop(int id) { by_id_.erase(id); }',
    'void Queue::Grow() { Check(&limit); }',
    'void Queue::Add(int n) { this->m_total += *m_total + n; }',
    'int Queue::Len() const { return by_id_.size(); }',
    'void Queue::Param(int by_id_) { by_id_ = 1; }',
    'void Other::Clear() { by_id_.clear(); }',
  ];
  assert.deepEqual(ownedPeers('src/queue.cpp', lines, '    return by_id_[id];', '    return by_id_[id] + limit + *m_total;'), [
    'void Queue::Drop(int id) { by_id_.erase(id); } — mutates: by_id_',
    'void Queue::Grow() { Check(&limit); } — mutates: limit',
    'void Queue::Add(int n) { this->m_total += *m_total + n; } — mutates: m_total',
  ]);
});

test('unread peers belong to the same qualified type as the edit', () => {
  const cases = [
    ['src/Queue.php', [
      '<?php', 'namespace A;', 'class Queue {',
      '  function read() {', '    return $this->head;', '  }',
      ...OWNED_PAD, '  function reset() { $this->head = 0; }', '}',
      'namespace B;', 'class Queue {',
      '  function unrelated() { $this->head = 0; }', '}',
    ], '    return $this->head;', '    return $this->head + 1;', 'function reset() { $this->head = 0; } — mutates: $this->head'],
    ['src/Queue.cs', [
      'namespace A {', 'class Queue {', '  int head;',
      '  int Read() {', '    return head;', '  }',
      ...OWNED_PAD, '  void Reset() { head = 0; }', '}', '}',
      'namespace B {', 'class Queue {', '  int head;',
      '  void Unrelated() { head = 0; }', '}', '}',
    ], '    return head;', '    return head + 1;', 'void Reset() { head = 0; } — mutates: head'],
    ['src/queue.cpp', [
      'namespace A {', 'class Queue {', '  int head;',
      '  int Read() {', '    return head;', '  }',
      '  void Reset();', '};', '}', ...OWNED_PAD,
      'void A::Queue::Reset() { head = 0; }',
      'namespace B {', 'void Queue::Unrelated() { this->head = 0; }', '}',
    ], '    return head;', '    return head + 1;', 'void A::Queue::Reset() { head = 0; } — mutates: head'],
    ['src/Queue.cs', [
      'class Queue {', '  int head;', '  int Read() {', '    return head;', '  }',
      ...OWNED_PAD, '  void Reset() { head = 0; }', '}',
      'class Queue<T> {', '  int head;', '  Queue() { head = 1; }', '  void Unrelated() { head = 0; }', '}',
      'class Queue<K, V> {', '  int head;', '  void Unrelated() { head = 0; }', '}',
    ], '    return head;', '    return head + 1;', 'void Reset() { head = 0; } — mutates: head'],
    ['src/queue.cpp', [
      'namespace A {', 'class Queue {', '  int head;',
      '  int Read() {', '    return head;', '  }',
      '  void Reset();', '};', '}', ...OWNED_PAD,
      'void ::A::Queue::Reset() { head = 0; }',
    ], '    return head;', '    return head + 1;', 'void ::A::Queue::Reset() { head = 0; } — mutates: head'],
  ];
  for (const [path, lines, from, to, writer] of cases) {
    assert.deepEqual(ownedPeers(path, lines, from, to), [writer], path);
  }
});

test('PHP property names can match methods and only __construct names the constructor', () => {
  const lines = [
    '<?php', 'class Queue {', '  private $state;',
    '  function read() {', '    return $this->state;', '  }',
    ...OWNED_PAD,
    '  function __Construct() { $this->state = 0; }',
    '  function Queue() { $this->state = 1; }',
    '  function state() { $this->state = 2; }',
    '}',
  ];
  assert.deepEqual(ownedPeers('src/Queue.php', lines, '    return $this->state;', '    return $this->state + 1;'), [
    'function Queue() { $this->state = 1; } — mutates: $this->state',
    'function state() { $this->state = 2; } — mutates: $this->state',
  ]);
});

test('C# generic parameter attributes do not count toward type arity', () => {
  const lines = [
    'class Queue<[Marker(1, 2)] T> {',
    '  int head;',
    '  int Read() {',
    '    return head;',
    '  }',
    ...OWNED_PAD,
    '  void Reset() { head = 0; }',
    '}',
    'class Queue<K, V> {',
    '  int head;',
    '  void Unrelated() { head = 0; }',
    '}',
  ];
  assert.deepEqual(ownedPeers('src/Queue.cs', lines, '    return head;', '    return head + 1;'), [
    'void Reset() { head = 0; } — mutates: head',
  ]);
});

test('C# finds fields before the final declarator and lists ordinary __construct methods', () => {
  const lines = [
    'class Queue {', '  int head, tail;',
    '  int Read() {', '    return head;', '  }',
    ...OWNED_PAD, '  void __construct() { head = 0; }', '}',
  ];
  assert.deepEqual(ownedPeers('src/Queue.cs', lines, '    return head;', '    return head + 1;'), [
    'void __construct() { head = 0; } — mutates: head',
  ]);
});
