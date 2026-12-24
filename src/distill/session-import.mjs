// Reads saved sessions from several coding agents into one shape:
// { source, model, turns: [{ actions: [{ kind, command, path, ok }] }] }
// One turn is one model response. One action is one operation, so a shell command
// that runs three look-ups counts as three actions. Nothing leaves this machine.
import { closeSync, openSync, readFileSync, readSync } from 'node:fs';

const CHECK = /\b(node\s+(--[\w=-]+\s+)*--test|(npm|pnpm|yarn|bun)\s+(run\s+)?(test|check|lint|typecheck|build)|vitest|jest|playwright\s+test|mix\s+(test|compile|credo|format)|cargo\s+(test|check|clippy|build)|go\s+(test|vet|build)|pytest|tsc|eslint|ruff|mypy|make\s+(test|check))\b/;
const DIFF = /^git\s+(-C\s+\S+\s+)?(diff|show|status)\b/;
const LOOKUP = /^(cat|head|tail|sed\s+-n|less|ls|tree|find|fd|rg|grep|git\s+grep|wc|jq|awk|stat|file|git\s+(log|blame|ls-files|rev-parse|branch|remote))\b/;
const SKIP = /^(cd|echo|printf|set|export|sleep|true|false|exit|do|done|then|fi|else|if|for|while|wait|\w+=\S*$)\b|^[({})\\]*$/;
const SCRIPT_WRITE = /\bsed\s+-i|\bperl\s+-\w*i|write_text\(|writeFile(Sync)?\(|open\([^)\n]*,\s*['"][wa]/;
const SCRATCH = /(^|\/)(tmp|temp|scratchpad|scratch|\.claude|\.codex|\.gemini)(\/|$)/;

const clean = cmd => cmd.replace(/\d?>>?\s*\/dev\/null|\d>&\d|&>\s*\/dev\/null/g, '');

/** Split one shell command into the operations it runs. */
export function shellActions(command, ok = null) {
  const source = clean(String(command ?? ''));
  const actions = [];
  // Heredoc bodies and quoted text are data; do not split or classify them as commands.
  const writes = [...source.matchAll(/\b(?:cat|tee)\b[^\n|;&]*?>{1,2}\s*["']?([^\s"';&|<]+)/g)].map(m => m[1]).filter(p => !SCRATCH.test(p) && !p.startsWith('$'));
  const bare = source.replace(/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n\s*\2(?=\s|$)/g, ' $3 ').replace(/'[^']*'|"(?:\\.|[^"\\])*"/g, 'Q');
  for (const part of bare.split(/&&|\|\||;|\n/)) {
    const text = part.trim().replace(/^(\w+=\S+\s+)+/, '').replace(/^(timeout\s+\S+|time|sudo|command)\s+/, '');
    if (!text || SKIP.test(text) || /^(cat|tee)\b[^|]*>/.test(text)) continue; // file writes are counted below
    const kind = CHECK.test(text) ? 'check' : DIFF.test(text) ? 'diff' : LOOKUP.test(text) ? 'lookup' : 'shell';
    actions.push({ kind, command: text.slice(0, 200), ok });
  }
  for (const path of writes) actions.push({ kind: 'script_edit', path, ok });
  if (!writes.length && SCRIPT_WRITE.test(source)) actions.push({ kind: 'script_edit', path: null, ok });
  return actions;
}

/** Map one tool call from any agent onto actions. */
export function toolActions(name, args = {}, ok = null) {
  const tool = String(name ?? '').toLowerCase();
  const path = args.path ?? args.file_path ?? args.AbsolutePath ?? args.TargetFile ?? args.notebook_path ?? null;
  const command = args.command ?? args.cmd ?? args.CommandLine;
  if (typeof command === 'string') {
    // Antigravity saves the command as a JSON string inside the arguments.
    let text = command;
    if (/^"[\s\S]*"$/.test(command)) { try { text = JSON.parse(command); } catch { text = command.slice(1, -1); } }
    return shellActions(text, ok);
  }
  if (/^(edit|write|multiedit|notebookedit|edit_file|write_to_file|replace_file_content|apply_patch|create_file)/.test(tool)) {
    return path && SCRATCH.test(String(path)) ? [{ kind: 'other', ok }] : [{ kind: 'edit', path, ok }];
  }
  if (/^(read|grep|glob|find|ls|view|list_dir|search|codebase_search)/.test(tool)) return [{ kind: 'lookup', path, ok }];
  return [{ kind: 'other', ok }];
}

const QUOTED = String.raw`(?:String\.raw)?(["'\`])((?:\\.|(?!\1)[^\\])*)\1`;
const LOADED_SHELL = new RegExp(String.raw`eval\(load\([^)]*\)\)\(\s*(?:load\([^)]*\)\s*\+\s*)?${QUOTED}`, 'g');
const CMD_ARGUMENT = new RegExp(String.raw`\bcmd\s*:\s*${QUOTED}`, 'g');
const unescape = text => text.replace(/\\(n|["'`])/g, (_, c) => (c === 'n' ? '\n' : c));

/** Codex can run a small script per call. Take the shell commands and patches out of it. */
export function codexScriptActions(script, ok = null) {
  const text = String(script ?? '');
  // A patch can be a template literal, with real line breaks, or a quoted string, with escaped ones.
  const patches = [...text.matchAll(/(?:^|\\n|["'`])\*\*\* (?:Add|Update|Delete) File: (.+?)(?=\\n|$)/gm)];
  if (patches.length) return patches.map(m => ({ kind: 'edit', path: m[1].trim(), ok })).filter(a => !SCRATCH.test(a.path));
  const shells = [LOADED_SHELL, CMD_ARGUMENT].flatMap(pattern => [...text.matchAll(pattern)].map(m => unescape(m[2])));
  const actions = shells.flatMap(s => shellActions(s, ok));
  return actions.length ? actions : [{ kind: 'other', ok }];
}

const lines = text => text.split('\n').flatMap(l => { try { return l ? [JSON.parse(l)] : []; } catch { return []; } });
const args = value => { if (typeof value !== 'string') return value ?? {}; try { return JSON.parse(value); } catch { return {}; } };
const exitOk = text => { const m = /exit(?:ed with)?[_ ]code["\s:]+(\d+)/i.exec(String(text ?? '')); return m ? m[1] === '0' : null; };

const IMPORTERS = {
  claude(rows) {
    const results = new Map(), turns = new Map(); let model = null;
    for (const r of rows) for (const b of Array.isArray(r.message?.content) ? r.message.content : []) if (b?.type === 'tool_result') results.set(b.tool_use_id, !b.is_error);
    for (const r of rows) {
      const m = r.message;
      if (r.type !== 'assistant' || r.isSidechain || !m || m.model === '<synthetic>') continue;
      model = m.model ?? model;
      const actions = turns.get(m.id) ?? turns.set(m.id, []).get(m.id);   // one response is saved as several rows
      for (const b of m.content ?? []) if (b?.type === 'tool_use') actions.push(...toolActions(b.name, b.input, results.get(b.id) ?? null));
    }
    return { model, turns: [...turns.values()] };
  },
  codex(rows) {
    const results = new Map(), turns = []; let model = null, open = null;
    for (const { payload: p } of rows) if (/tool_call_output|function_call_output/.test(p?.type)) results.set(p.call_id, exitOk(typeof p.output === 'string' ? p.output : JSON.stringify(p.output)?.replace(/\\"/g, '"')));
    for (const r of rows) {
      const p = r.payload ?? {};
      if (r.type === 'turn_context') model = p.model ?? model;
      // Token usage is recorded once per response, so it closes the turn.
      if (r.type === 'event_msg' && p.type === 'token_count') { open = null; continue; }
      if (r.type !== 'response_item' || !['custom_tool_call', 'function_call'].includes(p.type)) continue;
      if (!open) turns.push(open = []);
      const ok = results.get(p.call_id) ?? null;
      open.push(...(p.type === 'custom_tool_call' ? (p.name === 'apply_patch' || p.name === 'exec' ? codexScriptActions(p.input, ok) : [{ kind: 'other', ok }]) : toolActions(p.name, args(p.arguments), ok)));
    }
    return { model, turns };
  },
  antigravity(rows) {
    let model = null; const turns = [];
    for (const r of rows) {
      if (r.type !== 'PLANNER_RESPONSE') continue;
      model = r.model ?? model;
      turns.push((r.tool_calls ?? []).flatMap(c => toolActions(c.name, c.args)));
    }
    return { model, turns };
  },
  pi(rows) {
    const results = new Map(), turns = []; let model = null;
    const messages = rows.filter(r => (r.type === 'message' || r.type === 'message_end') && r.message).map(r => r.message);
    for (const m of messages) if (m.role === 'toolResult') results.set(m.toolCallId, !m.isError);
    for (const m of messages) {
      if (m.role !== 'assistant') continue;
      model = m.model ?? model;
      turns.push((Array.isArray(m.content) ? m.content : []).filter(b => b?.type === 'toolCall').flatMap(b => toolActions(b.name, args(b.arguments), results.get(b.id) ?? null)));
    }
    return { model, turns };
  },
};

/** Name the agent that saved a session, from the first part of its file. */
export function detectSource(head) {
  if (/"type":"(session_meta|turn_context|response_item)"/.test(head)) return 'codex';
  if (/"type":"PLANNER_RESPONSE"|"step_index":/.test(head)) return 'antigravity';
  if (/"sessionId":/.test(head)) return 'claude';
  if (/"type":"(message|message_end|session|agent_start)"/.test(head)) return 'pi';
  return null;
}

/** Read one saved session, or return null if its format is not recognized. */
export function importSession(file) {
  const fd = openSync(file, 'r'); const buffer = Buffer.alloc(65536);
  const head = buffer.toString('utf8', 0, readSync(fd, buffer, 0, buffer.length, 0)); closeSync(fd);
  const source = detectSource(head);
  if (!source) return null;
  const { model, turns } = IMPORTERS[source](lines(readFileSync(file, 'utf8')));
  return { source, model: model ?? 'unknown', turns: turns.filter(t => t.length).map(actions => ({ actions })) };
}

