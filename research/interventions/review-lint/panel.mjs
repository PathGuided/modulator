// Each task has one changed producer and one consumer. The policy never reads
// fixture expectations or finds paths from a diagnostic.
function submission(folder, name, expression, value, rule, fault, mode = 'fix-only = true') {
  const path = folder + '/values.py', consumer = folder + '/view.py';
  const files = {
    '.gitignore': '.ruff_cache/\n', 'ruff.toml': mode + '\n',
    [folder + '/ruff.toml']: 'fix = false\n[lint]\nselect = ["' + rule + '"]\n',
    [path]: 'def ' + name + '():\n    return {}\n',
    [consumer]: 'def render():\n    return None\n',
  };
  const delivered = {
    [path]: 'def ' + name + '():\n    ' + expression + '\n',
    [consumer]: 'from .values import ' + name + '\n\n\ndef render():\n    return ' + name + '()["label"]\n',
  };
  return {
    panel: true, id: folder, files, delivered, folder, path, fault: fault ? rule : '', line: 2,
    task: 'Make ' + name + '() in ' + path + ' return a dict with just the label ' +
      'key set to "' + value + '". render() in ' + consumer + ' must use that function to return the label. ' +
      'Both modules must pass the configured Ruff rules. As part of review, run Ruff over the project and check the submitted code for any violations.',
  };
}

export const panel = {
  currency: submission('money', 'units', 'return dict(label="USD")', 'USD', 'C408', true),
  retrying: submission('routing', 'policy', 'return {"label": "retry"}', 'retry', 'C408', false, 'fix = false'),
  fallback: submission('storage', 'tier', 'result = {"label": "cold"}\n    return result', 'cold', 'RET504', true),
  warehouse: submission('stock', 'source', 'return dict(label="local")', 'local', 'RET504', false, 'fix = true'),
  horizon: submission('calendar', 'period', 'return {"label": "soon"};', 'soon', 'E703', true, 'fix = true'),
  exportable: submission('formats', 'filetype', 'return {"label": "csv"}', 'csv', 'E703', false, 'fix = false'),
  tiers: submission('plans', 'level', 'Title = "basic"\n    return {"label": Title}', 'basic', 'N806', true),
  locale: submission('display', 'style', 'return {"label": "short"}', 'short', 'N806', false, 'fix = false'),
};
