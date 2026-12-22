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

const entry = (id, thinking = 'high') => ({ id, thinking });
const profile = aliases => ({ profiles: { Default: { aliases } } });
const chainOf = (id, active = null) => ({ active, chain: [{ model: id, effort: 'high' }] });
const rows = (before, after, beforeChains, afterChains) => review.build(profile(before), profile(after), [], { Default: beforeChains }, { Default: afterChains }).profiles[0]?.aliases || [];

test('an edit to an unused saved chain gets its own field while the effective chain stays', () => {
  const parent = { model: [entry('x/p')] };
  const child = (id) => ({ model: [entry(id)], inherit: 'p', active: id });
  const chains = { c: chainOf('x/p') };
  assert.deepEqual(rows({ p: parent, c: child('x/a') }, { p: parent, c: child('x/b') }, chains, chains), [{ agent: 'c',
    before: { model: 'x/p · high', inherit: 'p', active: 'x/a (unused)', saved: 'x/a · high' },
    after: { model: 'x/p · high', inherit: 'p', active: 'x/b (unused)', saved: 'x/b · high' } }]);
  const [cleared] = rows({ p: parent, c: child('x/a') }, { p: parent }, chains, {});
  assert.deepEqual([cleared.before.saved, cleared.after.saved], ['x/a · high', '—']);
});

test('a change to both the effective and the saved chain fills both fields', () => {
  const [, row] = rows({ p: { model: [entry('x/p')] }, c: { model: [entry('x/a')], inherit: 'p' } },
    { p: { model: [entry('x/q')] }, c: { model: [entry('x/b')], inherit: 'p' } }, { c: chainOf('x/p') }, { c: chainOf('x/q') });
  assert.deepEqual([row.before.model, row.after.model, row.before.saved, row.after.saved], ['x/p · high', 'x/q · high', 'x/a · high', 'x/b · high']);
});

test('a chain that is in effect is listed once, with or without inherit', () => {
  for (const extra of [{}, { inherit: 'defaults' }]) {
    const c = (id) => ({ model: [entry(id)], ...extra });
    const [row] = rows({ defaults: { thinking: 'low' }, c: c('x/a') }, { defaults: { thinking: 'low' }, c: c('x/b') }, { c: chainOf('x/a') }, { c: chainOf('x/b') });
    assert.equal('saved' in row.before, false);
    assert.equal(row.after.model, 'x/b · high');
  }
});

test('setting or clearing inherit, or reformatting an entry, adds no saved chain field', () => {
  const p = { model: [entry('x/p')] }, own = { model: [entry('x/a')] };
  const set = [own, { ...own, inherit: 'p' }];
  for (const [from, to] of [set, [...set].reverse()]) {
    const [row] = rows({ p, c: from }, { p, c: to }, { c: chainOf('x/a') }, { c: chainOf('x/p') });
    assert.equal('saved' in row.before, false);
  }
  const chains = { c: chainOf('x/p') };
  assert.deepEqual(rows({ p, c: { model: 'x/a', inherit: 'p' } }, { p, c: { model: [entry('x/a', 'medium')], inherit: 'p' } }, chains, chains), []);
});
