const test = require('node:test');
const assert = require('node:assert/strict');
const draft = require('../ui/models-draft.js');

test('draft preserves operation order and tracks dirty state', () => {
  const base = { ops: [], revision: 0, profile: 'Default', hash: 'a' };
  const first = draft.append(base, { op: 'duplicateProfile' });
  const second = draft.append(first, { op: 'setActiveProfile' });
  assert.deepEqual(second.ops.map(x => x.op), ['duplicateProfile', 'setActiveProfile']);
  assert.equal(draft.dirty(base), false);
  assert.equal(draft.dirty(second), true);
  assert.equal(draft.dirty(draft.revert(second)), false);
  assert.equal(draft.revert(second).revision, 3);
});

test('response identity includes revision, profile and base hash', () => {
  const current = { revision: 3, profile: 'Copy', hash: 'a' };
  assert.equal(draft.current(current, { ...current }), true);
  for (const change of [{ revision: 2 }, { profile: 'Default' }, { hash: 'b' }]) {
    assert.equal(draft.current(current, { ...current, ...change }), false);
  }
});

test('groups respect search, configuration, group filter and stable collapse ids', () => {
  const groups = { items: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'empty', name: 'Empty' }], membership: { ALICE: 'a', Bob: 'b' } };
  const rows = { Alice: true, Bob: false };
  const group = (query, filter, selected) => draft.groupRows(['Alice', 'Bob'], groups, rows, query, filter, selected);
  assert.deepEqual(group('', 'all', '').map(g => g.id), ['a', 'b', 'empty']);
  assert.deepEqual(group('ali', 'all', '').map(g => g.visible), [['Alice']]);
  assert.deepEqual(group('', 'unconfigured', '').map(g => g.id), ['b']);
  assert.deepEqual(group('', 'all', 'a').map(g => g.id), ['a']);
  const collapsed = draft.toggle({}, 'a');
  assert.deepEqual(draft.toggle(collapsed, 'b'), { a: true, b: true });
  assert.equal(draft.toggle(collapsed, 'a').a, false);
});

test('bulk operations capture members and optional effort', () => {
  const members = ['Alice', 'Bob'];
  const chain = [{ id: 'openai/gpt-5', thinking: 'high' }];
  const op = draft.groupOp('Copy', 'a', members, chain);
  members.pop(); chain[0].thinking = 'low';
  assert.deepEqual(op, { op: 'setGroupChain', profile: 'Copy', groupId: 'a', agents: ['Alice', 'Bob'], model: [{ id: 'openai/gpt-5', thinking: 'high' }] });
  assert.deepEqual(draft.replaceOp('Copy', 'a/b', 'c/d', ''), { op: 'replaceModel', profile: 'Copy', from: 'a/b', to: 'c/d' });
  assert.equal(draft.replaceOp('Copy', 'a/b', 'c/d', 'high').thinking, 'high');
});

test('toolbar data is unavailable during loading and for old helpers', () => {
  assert.equal(draft.toolbarConfig('loading', null, null), null);
  assert.equal(draft.toolbarConfig('error', {apiVersion: 1, config: {}}, null), null);
  const config = {groups: {items: []}};
  assert.equal(draft.toolbarConfig('ready', {apiVersion: 2, config}, null), config);
});

test('a rejected row preserves earlier staged operations and exposes its error', () => {
  const first = {op: 'setActiveProfile', profile: 'Copy'};
  const rejected = {op: 'editAliases', edits: {agent: {}}};
  const result = draft.rejectRow({ops: [first, rejected], revision: 2}, 'Invalid model');
  assert.deepEqual(result.ops, [first]);
  assert.deepEqual(result.invalidEdit, {name: 'agent', error: 'Invalid model'});
});

test('override indicator uses persisted active and survives draft changes', () => {
  const state = { effectiveProfile: 'Shell', config: { activeProfile: 'Default' }, profileError: 'Invalid override' };
  assert.deepEqual(draft.indicator(state), { effective: 'Shell', active: 'Default', error: 'Invalid override', differs: true });
  assert.deepEqual(draft.indicator({ ...state, notice: 'Saved', draft: draft.revert({ ops: [{}], revision: 0 }) }), draft.indicator(state));
});

test('deleted group resets its filter and disclosure focus id is stable', () => {
  assert.equal(draft.groupFilterAfterDelete('a', 'a'), '');
  assert.equal(draft.groupFilterAfterDelete('b', 'a'), 'b');
  assert.equal(draft.focusId('a b'), 'models-group-a%20b');
});

test('profile operations select an existing candidate view', () => {
  const config = { activeProfile: 'Default', profiles: { Default: {}, Extra: {} } };
  assert.equal(draft.candidateProfile('Extra', config, { op: 'renameProfile', profile: 'Extra', name: 'Renamed' }), 'Renamed');
  assert.equal(draft.candidateProfile('Extra', config, { op: 'deleteProfile', profile: 'Extra' }), 'Default');
});
test('rejected row requires a fresh successful preview before save', () => {
  const d = { ops: [{ op: 'editAliases', edits: { a: {} } }], revision: 2, previewRevision: 2 };
  const rejected = { ...d, ...draft.rejectRow(d, 'cycle') };
  assert.equal(draft.canSave(rejected), false);
  assert.equal(draft.canSave({ ...rejected, invalidEdit: null, ops: [{}], previewRevision: rejected.revision, previewOk: true }), true);
});
test('revert resets a filter for a draft-only group', () => {
  assert.equal(draft.validGroupFilter('draft', { items: [{ id: 'base' }] }), '');
});


test('review preview classifies stale files separately from other failures', () => {
  assert.equal(draft.reviewPreviewOutcome(200), 'ok');
  assert.equal(draft.reviewPreviewOutcome(409), 'conflict');
  for (const status of [422, 500]) assert.equal(draft.reviewPreviewOutcome(status), 'error');
});


test('clean refresh and save keep the viewed inactive profile', () => {
  const state = { effectiveProfile: 'Default', config: { activeProfile: 'Default', profiles: { Default: {}, Other: {} } } };
  assert.deepEqual(draft.refreshView('Other', state), { profile: 'Other', missing: null });
  assert.deepEqual(draft.refreshView('Other', { ...state }), { profile: 'Other', missing: null });
});

test('a deleted viewed profile falls back to the saved active profile', () => {
  const state = { effectiveProfile: 'Shell', config: { activeProfile: 'Default', profiles: { Default: {}, Shell: {} } } };
  assert.deepEqual(draft.refreshView('GPT only', state), { profile: 'Default', missing: 'GPT only' });
});

test('viewed, saved active and pending active profiles are distinct', () => {
  assert.deepEqual(draft.profileState('Other', { activeProfile: 'Default' }, { activeProfile: 'Next' }),
    { viewing: 'Other', activeOnDisk: 'Default', activeAfterSave: 'Next' });
});

test('stale preview preserves staged operations and requests conflict recovery', () => {
  const ops = [{ op: 'editAliases', profile: 'Other', edits: {} }];
  const result = draft.previewFailure({ ops }, 409);
  assert.equal(result.conflict, true);
  assert.deepEqual(result.ops, ops);
  assert.equal(draft.previewFailure({ ops }, 422).conflict, false);
});

test('model and inheritance search respects the selected group with no matches', () => {
  const groups = { items: [{ id: 'one' }, { id: 'two' }], membership: { Alice: 'one', Bob: 'two' } };
  const terms = { Alice: ['provider/fast'], Bob: ['parent'] };
  const filtered = (q, selected) => draft.groupRows(['Alice', 'Bob'], groups, { Alice: true, Bob: true }, q, 'all', selected, terms);
  assert.deepEqual(filtered('FAST', '').map(g => g.visible), [['Alice']]);
  assert.deepEqual(filtered('parent', 'two').map(g => g.visible), [['Bob']]);
  assert.deepEqual(filtered('fast', 'two'), []);
});

test('profile summary distinguishes saved, effective, and pending choices', () => {
  const state = { effectiveProfile: 'Override', config: { activeProfile: 'Saved' } };
  assert.equal(draft.profileSummary(state, 'Next'), 'Active · Saved   /   Effective · Override   /   After save · Next');
  assert.equal(draft.profileSummary({ ...state, effectiveProfile: 'Saved' }, 'Saved'), 'Active · Saved');
});

test('an ancestor chain replaces the own one, and the own chain is used only when no ancestor has a model', () => {
  const row = (ids, inherit = '') => ({ model: ids.map(id => ({ id })), inherit, active: '' });
  const rows = { root: row(['x/root']), mid: row(['x/mid'], 'root'), leaf: row(['x/leaf'], 'mid'), bare: row([]), own: row(['x/own'], 'bare'), loop: row(['x/loop'], 'loop') };
  const from = name => draft.effectiveChain(rows, name).modelFrom;
  assert.deepEqual(['leaf', 'mid', 'root', 'own', 'loop', 'bare'].map(from), ['root', 'root', 'root', 'own', 'loop', null]);
  assert.equal(draft.effectiveChain(rows, 'leaf').model, rows.root.model);
});

test('a group chain skips inheriting members', () => {
  const rows = { Alpha: { inherit: '' }, Beta: { inherit: 'Alpha' } };
  assert.deepEqual(draft.chainTakers(['alpha', 'beta', 'unknown'], rows), ['alpha', 'unknown']);
});

test('the inherit note names the source and only claims what is true', () => {
  assert.match(draft.inheritNote('a', true, 'base', 'x/m'), /inherited from base: x\/m\. This agent's own saved chain is kept but not used\./);
  assert.doesNotMatch(draft.inheritNote('a', false, 'base', 'x/m'), /kept but not used/);
  assert.match(draft.inheritNote('a', true, 'a', 'x/m'), /own saved chain is used: x\/m/);
  assert.match(draft.inheritNote('a', false, null, ''), /no model is set/);
});
