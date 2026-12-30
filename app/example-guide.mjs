// A made-up guide for the tests.
export const fixtureIdentity = { title: 'Emberfall Chronicles', release: '2026 Steam release', platform: 'PC',
  edition: 'Standard', patch: 'Steam build 1001', difficulty: 'Normal', dlc: [], mods: [] };
export const fixtureRegion = 'Lantern Harbor';
export const fixtureNextRegion = 'Ashen Woods';

const source = locator => ({ title: 'Emberfall field notes', url: 'https://guides.example/emberfall', locator });
const after = (...keys) => keys.map(key => ({ kind: 'completed', key, value: true }));
const objective = (key, title, sequence, path, goal, { category = 'story', priority = 'mandatory', requires = [], region = fixtureRegion } = {}) => ({
  id: 'fix.' + key, title, region, guideChapter: region, stage: 'main', sequence, priority, category,
  requirements: after(...requires), access: { location: path[0], route: path.join(' > ') }, steps: [goal],
  criteria: [{ stage: 'completed', goal }], guideFacts: [], sourceRef: source(title),
  sourceRefs: { objective: [source(title)], route: [source(title)], criteria: [source(title)] },
});

export const fixtureObjectives = [
  objective('land', 'Arrive at Lantern Harbor', 1, ['Harbor gate'], 'I reached the harbor gate.'),
  objective('room', 'Clear the dockside ambush', 2, ['Harbor gate', 'Dockside warehouse'], 'I cleared the ambush and can move again.',
    { requires: ['fix.land'] }),
  objective('chest', 'Open the chest behind the warehouse', 3, ['Dockside warehouse', 'Back alley'], 'The back-alley chest is open.',
    { category: 'collectible', priority: 'optional', requires: ['fix.room'] }),
  objective('emblem', 'Photograph the lighthouse crest', 4, ['Lighthouse steps'], 'I took the crest photo.',
    { category: 'photo', priority: 'optional', requires: ['fix.room'] }),
  objective('leave', 'Take the north road to the Ashen Woods', 5, ['North gate'], 'I reached the Ashen Woods.',
    { requires: ['fix.room'] }),
];
export const fixtureObjective = id => fixtureObjectives.find(row => row.id === id);

export function installFixtureGuide(app, campaign) {
  const game = app.db.get('SELECT game FROM campaigns WHERE id=?', campaign).game;
  for (const row of fixtureObjectives) app.catalogue.install(game, row, { basis: 'Invented test fixture', fixture: true });
  app.catalogue.revise(game);
  return game;
}
