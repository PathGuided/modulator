import assert from 'node:assert/strict';
import { calibration, layouts, replay, queries } from './fixtures.mjs';
import { grade } from './grade.mjs';
import { message } from './ranking.mjs';

for (const [i, probe] of calibration.entries()) {
  replay(layouts[probe.index], [probe], ({ request, intended }, event) => {
    const listing = event.observations.directory_listings[0].entries;
    const launch = arm => grade(message(event, request, arm), intended, listing);
    assert.equal(launch('distance').mark, i === 0 ? 'P' : 'F');
    assert.equal(launch('hybrid').mark, 'P');
    const text = message(event, request, 'hybrid');
    const wrong = listing.find(name => name !== intended);
    assert.equal(grade(text, wrong, listing).mark, 'F');
    assert.throws(() => grade(text.replace(intended, 'invented'), intended, listing));
    assert.throws(() => grade(text.replace(intended, wrong), intended, listing));
    assert.throws(() => grade(text.replace('Nearby entries: ', ''), intended, listing));
  });
}

// The observation cap is larger than any native layout in this screen.
const names = Array.from({ length: 100 }, (_, i) => 'a' + i + '.go').sort().concat('zsh_completions_test.go');
const miss = { request: 'zsh_completion_test.go', intended: names.at(-1) };
replay({ path: '.', names }, [miss], ({ request, intended }, event) => {
  const listing = event.observations.directory_listings[0].entries;
  for (const arm of ['signal', 'window', 'six', 'distance', 'exact', 'hybrid']) {
    const text = message(event, request, arm);
    assert.equal(grade(text, intended, listing).rank, 0);
  }
});

const tasks = Object.values(queries());
for (const kind of ['repeat','camel','extra','short']) {
  console.log(kind, tasks.filter(t => t.kind === kind).length);
}
console.log('Calibration 1/2 distance and 2/2 hybrid. Invalid reminders rejected. Listing cap preserved.');
