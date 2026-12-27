// Tarjan's strongly connected components algorithm (1972).
// Applied to spec rule interaction graphs: nodes are rules, edges mean
// "these two rules can apply in the same situation and must be satisfied
// simultaneously." SCCs with >1 node identify rule clusters that models
// tend to partially satisfy (keeping one rule while breaking another).

export function tarjanSCC(nodeCount, edges) {
  const adj = Array.from({ length: nodeCount }, () => []);
  for (const [from, to] of edges) {
    adj[from].push(to);
    adj[to].push(from); // interaction is symmetric
  }

  let index = 0;
  const indices = new Array(nodeCount).fill(-1);
  const lowlink = new Array(nodeCount).fill(0);
  const onStack = new Array(nodeCount).fill(false);
  const stack = [];
  const components = [];

  function strongConnect(v) {
    indices[v] = index;
    lowlink[v] = index;
    index++;
    stack.push(v);
    onStack[v] = true;

    for (const w of adj[v]) {
      if (indices[w] === -1) {
        strongConnect(w);
        lowlink[v] = Math.min(lowlink[v], lowlink[w]);
      } else if (onStack[w]) {
        lowlink[v] = Math.min(lowlink[v], indices[w]);
      }
    }

    if (lowlink[v] === indices[v]) {
      const component = [];
      let w;
      do {
        w = stack.pop();
        onStack[w] = false;
        component.push(w);
      } while (w !== v);
      components.push(component);
    }
  }

  for (let v = 0; v < nodeCount; v++) {
    if (indices[v] === -1) strongConnect(v);
  }

  return components;
}

// Build an interaction graph from rule definitions.
// Each rule has: id, text, and triggers (situations where it applies).
// Two rules interact if they share at least one trigger.
export function buildInteractionGraph(rules) {
  const edges = [];
  for (let i = 0; i < rules.length; i++) {
    for (let j = i + 1; j < rules.length; j++) {
      const shared = rules[i].triggers.filter(t => rules[j].triggers.includes(t));
      if (shared.length > 0) {
        edges.push([i, j]);
      }
    }
  }
  return edges;
}

// Find interacting rule clusters (SCCs with >1 rule).
export function findInteractionClusters(rules) {
  const edges = buildInteractionGraph(rules);
  const components = tarjanSCC(rules.length, edges);
  return components
    .filter(c => c.length > 1)
    .map(c => ({
      ruleIds: c.map(i => rules[i].id),
      ruleIndexes: c,
      sharedTriggers: [...new Set(
        c.flatMap(i => rules[i].triggers)
          .filter(t => c.filter(j => rules[j].triggers.includes(t)).length > 1)
      )],
    }));
}

// Format rules for the prompt. In "flat" mode, each rule is listed separately.
// In "scc" mode, interacting rules are grouped with explicit interaction notes.
export function formatRules(rules, clusters, mode) {
  if (mode === 'flat') {
    return rules.map((r, i) => `### Rule ${i + 1}: ${r.id}\n${r.text}`).join('\n\n');
  }

  // SCC mode: group interacting rules
  const clustered = new Set(clusters.flatMap(c => c.ruleIndexes));
  const parts = [];

  for (const cluster of clusters) {
    const ruleTexts = cluster.ruleIndexes.map(i => {
      const r = rules[i];
      return `  - **${r.id}**: ${r.text}`;
    }).join('\n');
    const triggers = cluster.sharedTriggers.join(', ');
    parts.push(
      `### Interacting Rule Group [${cluster.ruleIds.join(' + ')}]\n` +
      `These rules can apply **simultaneously** in the same situation (${triggers}). ` +
      `Your implementation must satisfy **all** of them at the same time — satisfying one while violating another is a bug.\n` +
      `${ruleTexts}`
    );
  }

  for (let i = 0; i < rules.length; i++) {
    if (!clustered.has(i)) {
      parts.push(`### Rule ${i + 1}: ${rules[i].id}\n${rules[i].text}`);
    }
  }

  return parts.join('\n\n');
}
