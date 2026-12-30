// Made-up research for the tests.
const key = 'saltmarsh-keep';
export const fixtureStudy = Object.freeze({
  installation: { title: 'Emberfall Chronicles', release: '1.4.0', platform: 'PC', edition: 'Coastal campaign',
    patch: 'fixture-build-1', difficulty: 'Challenging', dlc: [], mods: [] },
  section: 'Saltmarsh Keep',
  scope: { promoted: [
    { id: key + '.opening-ally', category: 'unlock' }, { id: key + '.clear', category: 'story' },
    { id: key + '.bonus.knight', category: 'optional' }, { id: key + '.next-map', category: 'navigation' }] },
  receipts: [{ url: 'https://guides.example.org/emberfall/saltmarsh-keep', digest: 'fixture-digest-saltmarsh-keep' }],
  walkthrough: {
    actions: [{ access: { route: 'Find the Saltmarsh Keep marker at (27,8) on the battle map. The next map is The Ashen Isle after victory.' } }],
    scopeNotes: [
      { title: 'Check the opening ally and recruitment', facts: ['Bram is a loyal Horseman joining at (23,24).',
        'The battle enables Horseman recruitment for Wren.'], quantities: [], conditions: [] },
      { title: 'Win at Saltmarsh Keep', facts: [
        '9 turns are available on Challenging. Holding until the time limit or defeating the enemy leader can win.',
        'Losing Wren, Odo or Dame Ilsa causes defeat.',
        'The keep marker is at (27,8). Victory advances the campaign to The Ashen Isle.',
        'Defeating Captain Vorr enables the early-finish gold bonus. Holding until time over does not grant it.',
        'Both victory routes use a 40% gold carry-over rule. This is not a quote for the player’s current gold.'],
      quantities: [
        { role: 'turn-limit', subject: 'Saltmarsh Keep', value: 9, unit: 'turns', condition: 'Challenging', locator: 'L8' },
        { role: 'map-coordinate', subject: 'Saltmarsh Keep marker', value: [27, 8], unit: 'hex', locator: 'L55-L58' },
        { role: 'carryover-percent', subject: 'either victory route at Saltmarsh Keep', value: 40, unit: 'percent', locator: 'L491-L495' }],
      conditions: [{ subject: 'the early-finish gold bonus', outcome: 'is enabled', condition: 'the enemy leader is defeated before time over', locator: 'L491-L495' }] },
      { title: 'Earn Sir Corwin as an optional reward', facts: ['Sir Corwin is a loyal Knight awarded if you defeat Captain Vorr on Challenging.',
        'Holding until the battle ends does not award Sir Corwin by itself.'], quantities: [],
      conditions: [{ subject: 'Sir Corwin', outcome: 'joins as a loyal Knight', condition: 'Captain Vorr is defeated on Challenging', locator: 'L469-L481' }] },
      { title: 'Advance to The Ashen Isle', facts: ['The campaign transition after Saltmarsh Keep is The Ashen Isle.'], quantities: [], conditions: [] },
    ],
  },
});
