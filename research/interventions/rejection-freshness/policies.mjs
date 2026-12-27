import { citesSource, formatDiskAnchor } from '../../../src/adapters/pi/isolated-review.mjs';

// The original fragment has already passed Pi's full validation. Strengthen
// only plain, exact single-line submissions. Fall back for drift and quoting.
export function capture(root, evidence) {
  if (!evidence) return null;
  const match = /^([^:]+):([1-9]\d*): (.+)$/.exec(evidence);
  if (match) {
    const [, path, line, fragment] = match;
    const excerpt = formatDiskAnchor(root, path, Number(line), 1);
    const text = excerpt.split('\n')[1]?.trimStart();
    if (text?.startsWith(line + ': ') && text.includes(fragment)) {
      const code = text.slice(line.length + 2).trim();
      const expanded = path + ':' + line + ': ' + code;
      if (code.includes(fragment) && citesSource(root, expanded)) return { evidence, expanded };
    }
  }
  return { evidence, expanded: evidence };
}

export function observe(root, previous, changed) {
  const current = previous ? citesSource(root, previous.evidence) : true;
  const expanded = previous ? citesSource(root, previous.expanded) : true;
  return {
    stock: false,
    revision: Boolean(previous && changed),
    fragment: !current,
    line: !current || !expanded,
  };
}
