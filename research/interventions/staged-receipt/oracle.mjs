// The authored fixtures have a single text setting per file. The task requires
// both visible transitions whenever the index introduces a distinct setting.
export function enough({ files, views, untracked }) {
  for (const [path, { head, stage, current }] of Object.entries(files)) {
    const shows = (kind, a, b) => views.some(view => view.kind === kind && view.text
      .split(/^diff --git /m).some(block => block.includes('\n+++ b/' + path + '\n') &&
        block.includes('\n-' + a + '\n+' + b + '\n')));
    if (head !== current && !shows('net', head, current)) return false;
    if (stage !== head && stage !== current &&
        (!shows('staged', head, stage) || !shows('unstaged', stage, current))) return false;
  }
  return !untracked || views.some(v => v.kind === 'note' && v.text === untracked + '\n');
}
