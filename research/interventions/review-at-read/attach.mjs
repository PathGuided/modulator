const prefix = '[harness] These lines differed from HEAD at build entry and match HEAD now. Selected tracked files only.';
const short = s => typeof s === 'string' && s.length && s.length <= 8192 && !s.includes('\0');

export function place(messages, record, arm) {
  if (!record || !['at', 'quote'].includes(arm)) return { messages, sent: false };
  const copy = messages.slice();
  const first = messages[0];
  const suffix = '\n\n' + record;
  if (typeof first.content !== 'string' || !first.content.endsWith(suffix)) throw Error('Expected review record');
  copy[0] = { ...first, content: first.content.slice(0, -suffix.length) };
  const [title, position, ...other] = record.split('\n');
  const match = /^([\w./-]+):([1-9]\d*)$/.exec(position);
  if (title !== prefix || other.length || !match) return { messages: copy, sent: false };
  const [, path, number] = match;
  const ids = new Set();
  for (const [i, m] of copy.entries()) {
    if (m.role === 'assistant') {
      for (const b of m.content) {
        if (b.type !== 'toolCall' || b.name !== 'read') continue;
        const { path: name, offset, limit } = b.arguments;
        if (typeof name !== 'string' || offset != null || limit != null) continue;
        if (name.replace(/^\/workspace\/|^\.\//, '') === path) ids.add(b.id);
      }
    }
    if (m.role !== 'toolResult' || m.toolName !== 'read' || m.isError || !ids.has(m.toolCallId)) continue;
    const [block, status, ...rest] = m.content;
    if (rest.length || (status && !/^\[harness\] turn \d+ \| context /.test(status.text))) continue;
    if (block?.type !== 'text' || !short(block.text)) continue;
    const line = block.text.split(/\r?\n/)[Number(number) - 1];
    if (!line || line.length > 160) continue;
    const text = record + (arm === 'quote' ? '  ' + JSON.stringify(line) : '');
    copy[i] = { ...m, content: [...m.content, { type: 'text', text }] };
    return { messages: copy, sent: true };
  }
  return { messages: copy, sent: false };
}
