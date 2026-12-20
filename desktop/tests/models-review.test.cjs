const test = require('node:test');
const assert = require('node:assert/strict');
const review = require('../ui/models-review.js');
test('review compares aliases and describes profile and group operations', () => {
  const base = { activeProfile: 'Default', profiles: { Default: { aliases: { a: { model: [{ id: 'x/a', thinking: 'low' }], inherit: 'b', active: 'x/a' } } } }, groups: { items: [{ id: 'g', name: 'Old' }] } };
  const candidate = { activeProfile: 'Copy', profiles: { Default: { aliases: { a: { model: [{ id: 'x/b', thinking: 'high' }] } } }, Copy: { aliases: {} } }, groups: { items: [{ id: 'g', name: 'New' }] } };
  const result = review.build(base, candidate, [{ op: 'duplicateProfile', from: 'Default', name: 'Copy' }, { op: 'setActiveProfile', profile: 'Copy' }, { op: 'renameGroup', id: 'g', name: 'New' }, { op: 'moveAgent', agent: 'a', groupId: 'g' }]);
  assert.deepEqual(result.profiles[0].aliases[0], { agent: 'a', before: { model: 'x/a · low', inherit: 'b', active: 'x/a' }, after: { model: 'x/b · high', inherit: '—', active: '—' } });
  assert.equal(result.profileChanges.length, 2);
  assert.equal(result.groupChanges.length, 2);
});
test('review uses preview chains for inherited legacy effort', () => {
  const base = { profiles: { Default: { aliases: { a: { model: 'x/a', inherit: 'parent' } } } } };
  const after = structuredClone(base);
  after.profiles.Default.aliases.a.model = [{ id: 'x/a', thinking: 'medium' }];
  const chains = effort => ({ a: { chain: [{ model: 'x/a', effort }] } });
  const result = review.build(base, after, [], { Default: chains('high') }, { Default: chains('medium') });
  assert.equal(result.profiles[0].aliases[0].before.model, 'x/a · high');
  assert.equal(result.profiles[0].aliases[0].after.model, 'x/a · medium');
});

test('affected agents are counted once across profiles and group moves', () => {
  const base = { profiles: { A: { aliases: { alpha: { model: ['a'] }, beta: {} } }, B: { aliases: { alpha: {} } } }, groups: { membership: { alpha: 'one', beta: 'one' } } };
  const candidate = { profiles: { A: { aliases: { alpha: { model: ['b'] }, beta: {} } }, B: { aliases: { alpha: { model: ['c'] } } } }, groups: { membership: { alpha: 'two', beta: 'one' } } };
  assert.equal(review.affectedAgentCount(base, candidate), 1);
  assert.equal(review.affectedAgentCount(base, base), 0);
});
