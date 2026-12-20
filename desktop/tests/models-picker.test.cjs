const test = require('node:test');
const assert = require('node:assert/strict');
const { sortModelIds, inheritChoices, filterPickerChoices } = require('../ui/models-picker.js');

test('prioritizes Claude and Codex providers while sorting models within groups', () => {
  const ids = ['grok-build/z', 'openai-codex/z', 'agy/z', 'anthropic/z', 'grok-build/a', 'openai-codex/a', 'agy/a', 'anthropic/a', 'anthropic/a'];
  assert.deepEqual(sortModelIds(ids), [
    'anthropic/a', 'anthropic/z', 'openai-codex/a', 'openai-codex/z',
    'agy/a', 'agy/z', 'grok-build/a', 'grok-build/z',
  ]);
  assert.equal(ids.length, 9);
});

const groups = {
  items: [{ id: 'kit', name: 'Agent Kit' }, { id: 'empty', name: 'Empty' }, { id: 'games', name: 'Games' }],
  membership: { Alice: 'games', BOB: 'kit', Clara: 'kit', Dave: 'games' },
};

test('inherit choices follow draft group order and omit the selected agent and empty groups', () => {
  const names = ['Alice', 'Bob', 'Clara', 'Dave'];
  const choices = inheritChoices(names, groups, 'clara', '');
  assert.deepEqual(choices, [
    { value: '', label: 'None', group: '' },
    { value: 'Bob', label: 'Bob', group: 'Agent Kit' },
    { value: 'Alice', label: 'Alice', group: 'Games' },
    { value: 'Dave', label: 'Dave', group: 'Games' },
  ]);
  assert.deepEqual(names, ['Alice', 'Bob', 'Clara', 'Dave']);
  assert.deepEqual(inheritChoices(['Bob'], groups, 'Bob', 'BOB'), [choices[0]]);
});

test('inherit search matches agents and groups, and a miss cannot accidentally remove inheritance', () => {
  const choices = inheritChoices(['Alice', 'Bob', 'Clara', 'Dave'], groups, 'Alice', 'Bob');
  const results = term => filterPickerChoices(choices, term, true).map(entry => entry.value);
  assert.deepEqual(results(' KIT '), ['Bob', 'Clara']);
  assert.deepEqual(results('arA'), ['Clara']);
  assert.deepEqual(results('no'), []);
  assert.deepEqual(results('None'), ['']);
  assert.deepEqual(results(''), ['', 'Bob', 'Clara', 'Dave']);
  assert.deepEqual(results('Alice'), []);
});

test('inherit choices retain an unknown current target and ungrouped agents without duplication', () => {
  const choices = inheritChoices(['Alice', 'Bob', 'Unknown'], groups, 'Alice', 'Former');
  assert.deepEqual(choices.slice(-2).map(entry => [entry.group, entry.value]), [['Ungrouped', 'Unknown'], ['Ungrouped', 'Former']]);
  assert.deepEqual(inheritChoices(['Alice', 'Bob'], groups, 'Alice', 'BOB').map(entry => entry.value), ['', 'BOB']);
});
