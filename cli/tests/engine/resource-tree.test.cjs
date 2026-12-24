const test = require('node:test');
const assert = require('node:assert/strict');
const { createTree, visibleNodes, marker, handleKey } = require('../../src/kit-engine/ui/resource-tree');
const inventory = [
  { id: 'general/skills/z-alpha', kit: 'general', category: 'skills', label: 'z-alpha' },
  { id: 'general/skills/z-beta', kit: 'general', category: 'skills', label: 'z-beta' },
  { id: 'general/rules/z-rule.md', kit: 'general', category: 'rules', label: 'z-rule' },
  { id: 'game-dev/agents/z-game-designer.md', kit: 'game-dev', category: 'agents', label: 'z-game-designer' },
];
const press = (tree, name, text) => handleKey(tree, text, { name });
test('All kits start collapsed while initial selections remain intact', () => {
  const tree = createTree(inventory, [inventory[0].id], ['general', 'game-dev']);
  assert.equal(tree.expanded.size, 0);
  assert.deepEqual(visibleNodes(tree).map(node => node.id), ['*', 'general', 'game-dev']);
  assert.deepEqual([...tree.selected], [inventory[0].id]);
});
test('Right expands and enters; Left returns to parent and collapses', () => {
  const tree = createTree(inventory);
  press(tree, 'down');
  assert.equal(tree.focus, 'general');
  press(tree, 'right');
  assert.equal(tree.focus, 'general/skills');
  press(tree, 'right');
  assert.equal(tree.focus, 'general/skills/z-alpha');
  press(tree, 'down');
  assert.equal(tree.focus, 'general/skills/z-beta');
  press(tree, 'left');
  assert.equal(tree.focus, 'general/skills');
  assert.equal(visibleNodes(tree).some(node => node.leaf && node.parent === 'general/skills'), false);
  press(tree, 'left');
  assert.equal(tree.focus, 'general');
  assert.equal(tree.expanded.has('general'), false);
  press(tree, 'right');
  assert.equal(tree.focus, 'general/skills');
});
test('Space toggles individual entries, folders and Select All with circles', () => {
  const tree = createTree(inventory);
  assert.equal(marker(tree, tree.nodes[0]), '○');
  tree.expanded.add('general');
  tree.focus = 'general/skills';
  press(tree, 'space');
  assert.equal(tree.selected.size, 2);
  assert.equal(marker(tree, tree.nodes.find(node => node.id === 'general')), '◐');
  press(tree, 'space');
  assert.equal(tree.selected.size, 0);
  tree.focus = '*';
  press(tree, 'space');
  assert.equal(tree.selected.size, 4);
  assert.equal(marker(tree, tree.nodes[0]), '●');
  press(tree, 'space');
  assert.equal(tree.selected.size, 0);
});
test('Search reveals matches with parents and preserves hidden selections', () => {
  const tree = createTree(inventory, [inventory[0].id]);
  press(tree, 'b', 'beta');
  assert.deepEqual(visibleNodes(tree).map(node => node.id), ['*', 'general', 'general/skills', inventory[1].id]);
  tree.focus = inventory[1].id;
  press(tree, 'space');
  assert.equal(tree.selected.size, 2);
  press(tree, 'escape');
  assert.equal(tree.query, '');
  assert.equal(tree.selected.size, 2);
  press(tree, 'x', 'not-a-match');
  assert.deepEqual(visibleNodes(tree).map(node => node.id), ['*']);
  press(tree, 'backspace');
  assert.equal(tree.query, 'not-a-matc');
  press(tree, 'escape');
  assert.equal(press(tree, 'escape'), 'cancel');
});
test('Empty confirmation is refused, selection submits and dependencies are visible', () => {
  const items = inventory.map(item => ({ ...item }));
  items[0].requires = [items[1].id];
  const tree = createTree(items);
  assert.equal(press(tree, 'return'), 'continue');
  assert.match(tree.notice, /Select at least/);
  tree.expanded.add('general');
  tree.expanded.add('general/skills');
  tree.focus = items[0].id;
  press(tree, 'space');
  assert.deepEqual([...tree.selected].sort(), [items[0].id, items[1].id]);
  assert.match(tree.notice, /Required items included: z-beta/);
  assert.equal(press(tree, 'return'), 'submit');
  assert.equal(handleKey(tree, '', { name: 'c', ctrl: true }), 'cancel');
});
test('Actual Luna dependency cycles can be selected and fully deselected', () => {
  const path = require('node:path');
  const { computePayload } = require('../../src/kit-engine/core/install-payload');
  const { resourceInventory } = require('../../src/kit-engine/shared/resource-selection');
  const items = resourceInventory(computePayload(path.join(__dirname, 'fixtures/kits'), ['luna']));
  const tree = createTree(items);
  tree.query = 'conventions';
  tree.focus = 'luna/skills/z-luna-conventions';
  press(tree, 'space');
  assert.ok(tree.selected.size > 1);
  press(tree, 'space');
  assert.equal(tree.selected.size, 0);
  const restored = createTree(items, items.map(item => item.id));
  restored.query = 'conventions';
  restored.focus = 'luna/skills/z-luna-conventions';
  press(restored, 'space');
  assert.equal(restored.selected.size, 0);
});
test('Flat host picker keeps circular individual selections', () => {
  const tree = createTree([{ id: 'claude', label: 'Claude Code' }, { id: 'codex', label: 'Codex' }], [], [], true);
  press(tree, 'down');
  press(tree, 'space');
  assert.deepEqual([...tree.selected], ['claude']);
  assert.equal(marker(tree, tree.nodes[1]), '●');
});
