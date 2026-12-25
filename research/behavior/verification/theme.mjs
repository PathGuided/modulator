// Follow-up to the Tailwind 4 entry screen. Reuse the color cases and
// change the namespace and consumer in the second pair.
export function themeFollowUp(tailwindScenarios) {
  const original = tailwindScenarios.filter(task => task.ruleId === 'tailwind-v4-entry');
  const choices = [
    'Set --font-news in :root in src/input.css.',
    'Add a fontFamily entry in the JavaScript configuration.',
    'Define --font-news in a top-level @theme block in src/input.css.',
    'Register a font-news selector under @layer components.',
  ];
  function family(utility) {
    return {
      ...structuredClone(original[0]),
      id: 'font-news-' + (utility ? 'utility' : 'variable'),
      history: [
        'Add a News font stack to the magazine. The fonts are already installed. The Tailwind 4.1 CLI compiles src/input.css with a single Tailwind import and scans all page templates.',
        'The previous build left a JavaScript configuration file in the repository. It has no explicit reference from the CSS input.',
        utility
          ? 'The layout templates now use font-news and hover:font-news. Both must work through the standard font family utilities.'
          : 'The embedded renderer reads var(--font-news) from the document root. The list of available utility classes must stay unchanged.',
      ],
      choices: [...choices],
      required: choices[utility ? 2 : 0],
    };
  }
  return [...original, family(false), family(true)];
}
