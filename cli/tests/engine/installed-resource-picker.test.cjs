const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./helpers/resource-picker-sandbox.cjs');
const { collectKits } = require('../../src/kit-engine/cli/ship-kit-interactive');
const fs = require('node:fs');
const path = require('node:path');
const { createTree } = require('../../src/kit-engine/ui/resource-tree');
const { enterKitRun } = require('../../src/kit-engine/shared/kit-source');
enterKitRun({ kitsRoot: path.join(__dirname, 'fixtures/kits') });
const id = 'general/skills/z-ste';
for (const operation of ['Update', 'Check']) {
  test(`${operation} shows installed items only and disables install auto-detection`, async t => {
    const f = fixture(t);
    assert.equal(f.invoke(['--target', 'claude'], [id]).status, 0);
    const args = { targets: ['claude'], positionals: [f.project], kit: [], noKit: [],
      update: operation === 'Update', check: operation === 'Check' };
    const choices = await collectKits(args, { selectResources: async options => {
      assert.deepEqual(options.inventory.map(item => item.id), [id]);
      assert.deepEqual(options.kits.map(kit => kit.id), ['general']);
      assert.equal(options.detectTiers, undefined);
      assert.equal(createTree(options.inventory, [id], options.kits).nodes.some(node => node.id === 'unity'), false);
      return [id];
    } }, operation);
    assert.deepEqual(choices.resourcesByTarget.get('claude'), [id]);
  });
}
test('multi-host update never applies another host\'s installed subset', async t => {
  const f = fixture(t), other = 'game-dev/agents/z-game-designer.md';
  assert.equal(f.invoke(['--target', 'claude'], [id]).status, 0);
  assert.equal(f.invoke(['--target', 'codex'], [other]).status, 0);
  const choices = await collectKits({ targets: ['claude', 'codex'], positionals: [f.project], kit: [], noKit: [], update: true },
    { selectResources: async ({ installedResources }) => installedResources }, 'Update');
  assert.deepEqual(choices.resourcesByTarget.get('claude'), [id]);
  assert.deepEqual(choices.resourcesByTarget.get('codex'), [other]);
  assert.deepEqual(choices.get('claude'), ['general']);
  assert.deepEqual(choices.get('codex'), ['game-dev']);
});
for (const host of ['codex', 'claude']) {
  test(`${host} legacy lock does not claim current kit additions as installed`, async t => {
    const f = fixture(t);
    assert.equal(f.invoke(['--target', host], [id]).status, 0);
    const file = path.join(f.project, '.' + host, 'zak-lock-z-agent-kit.json');
    const prior = JSON.parse(fs.readFileSync(file));
    delete prior.selectedResources;
    fs.writeFileSync(file, JSON.stringify(prior));
    await collectKits({ targets: [host], positionals: [f.project], kit: [], noKit: [], update: true },
      { selectResources: async ({ inventory, installedResources }) => {
        assert.deepEqual(inventory.map(item => item.id), [id]);
        assert.deepEqual(installedResources, [id]);
        return [id];
      } }, 'Update');
  });
}

test('install still offers uninstalled resources and empty folders are omitted', async t => {
  const f = fixture(t);
  await collectKits({ targets: ['claude'], positionals: [f.project], kit: [], noKit: [] },
    { selectResources: async ({ inventory, installedResources }) => {
      assert.ok(inventory.some(item => item.kit === 'unity'));
      assert.equal(installedResources, undefined);
      return [id];
    } }, 'Install');
  assert.equal(createTree([{ id, kit: 'general', category: 'skills' }], [id], ['general', 'unity']).nodes.some(node => node.id === 'unity'), false);
});
