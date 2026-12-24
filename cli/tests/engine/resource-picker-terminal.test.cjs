const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PassThrough } = require('node:stream');
const { styleText, stripVTControlCharacters } = require('node:util');
const { transformSync } = require('esbuild');
const { runInNewContext } = require('node:vm');
const UI = path.resolve(__dirname, '../../src/kit-engine/ui');
const moduleState = { exports: {} }, sessionState = { exports: {} };
runInNewContext(transformSync(fs.readFileSync(path.join(UI, 'ui-session.jsx'), 'utf8'), { format: 'cjs' }).code, { module: sessionState });
runInNewContext(transformSync(fs.readFileSync(path.join(UI, 'resource-picker.jsx'), 'utf8'), { format: 'cjs' }).code, {
  module: moduleState, process, AbortController, queueMicrotask, require: id => id === '@clack/prompts' ? require(id)
    : id === './ui-session.jsx' ? sessionState.exports
      : id.startsWith('.') ? require(path.join(UI, id)) : require(id),
});
const { renderTree, promptTree } = moduleState.exports;
const { createTree } = require('../../src/kit-engine/ui/resource-tree');
const inventory = Array.from({ length: 30 }, (_, index) => ({ id: `general/skills/z-item-${index}`,
  kit: 'general', category: 'skills', label: `z-item-${index}` }));
test('Terminal rendering is bounded, scrolls to focus and uses circle markers', () => {
  const tree = createTree(inventory, [inventory[0].id]);
  tree.expanded.add('general');
  tree.expanded.add('general/skills');
  tree.focus = inventory[29].id;
  const frame = stripVTControlCharacters(renderTree(tree, 'Select resources', 18, 80));
  assert.ok(frame.split('\n').length <= 18);
  assert.match(frame, /❯.*○ z-item-29/);
  assert.match(frame, /↑ \d+ more/);
  assert.match(frame.split('\n').at(-1), /^└/);
  assert.doesNotMatch(frame, /[□■☐☑]/);
  const small = stripVTControlCharacters(renderTree(tree, 'Select resources', 12, 24));
  assert.ok(small.split('\n').every(line => Array.from(line).length <= 23));
});
test('Actual Clack arrow/space/Enter input selects an item and restores terminal state', async () => {
  const input = new PassThrough(), output = new PassThrough();
  input.pause();
  const modes = [];
  input.setRawMode = mode => modes.push(mode);
  output.rows = 18; output.columns = 80;
  let frames = '';
  output.on('data', bytes => { frames += bytes.toString(); });
  const pending = promptTree({ inventory, message: 'Select resources', input, output });
  input.write('\x1b[B\x1b[C\x1b[C \r');
  const result = await pending;
  assert.deepEqual(Array.from(result), [inventory[0].id]);
  assert.equal(modes[0], true);
  assert.equal(modes.at(-1), false);
  assert.equal(input.listenerCount('keypress'), 0);
  assert.equal(output.listenerCount('resize'), 0);
  assert.equal(input.isPaused(), true);
  assert.match(stripVTControlCharacters(frames), /● z-item-0/);
  assert.ok(frames.endsWith('\x1b[?25h'));
});
test('Ctrl-C cancels without leaving raw mode or key listeners', async () => {
  const input = new PassThrough(), output = new PassThrough();
  const modes = [];
  input.setRawMode = mode => modes.push(mode);
  output.resume();
  const pending = promptTree({ inventory, message: 'Select resources', input, output });
  input.write('\x03');
  assert.equal(await pending, null);
  assert.equal(modes[0], true);
  assert.equal(modes.at(-1), false);
  assert.equal(input.listenerCount('keypress'), 0);
  assert.equal(input.isPaused(), true);
});

function terminal(options = {}) {
  const input = new PassThrough(), output = new PassThrough();
  input.pause(); input.isRaw = !!options.raw;
  const modes = [];
  input.setRawMode = mode => { input.isRaw = mode; modes.push(mode); };
  output.rows = 18; output.columns = 80;
  let frames = '';
  output.on('data', bytes => { frames += bytes.toString(); });
  const pending = promptTree({ inventory, message: 'Select resources', input, output });
  return { input, output, modes, pending, frames: () => frames };
}
test('Clack colors style focus, selected circles, folders and prompt framing without broken ANSI', () => {
  const colors = Object.fromEntries(['dim', 'bold', 'underline', 'yellow', 'cyan', 'green', 'red']
    .map(tone => [tone, text => styleText(tone, String(text), { validateStream: false })]));
  const tree = createTree(inventory, [inventory[0].id]);
  const frame = renderTree(tree, 'Select\x1b[31m resources', 18, 80, colors);
  assert.match(frame, /\x1b\[33m◆/);
  assert.match(frame, /\x1b\[36m❯/);
  assert.match(frame, /\x1b\[32m◐/);
  assert.match(frame, /\x1b\[4m/);
  assert.match(frame, /\x1b\[1mgeneral/);
  assert.doesNotMatch(frame, /\x1b\[31m/);
  const plain = text => text.replace(/\x1b\[[0-9;]*m/g, '');
  for (const width of [8, 24, 80]) {
    const small = renderTree(tree, 'Select resources', 18, width, colors);
    assert.ok(plain(small).split('\n').every(line => Array.from(line).length < width));
    assert.ok(!plain(small).includes('\x1b'), 'clipping retains complete color sequences');
  }
});
test('Search retains uppercase and vi-style letters; Escape clears once before cancellation', async () => {
  const t = terminal();
  t.input.write('JkL');
  assert.match(stripVTControlCharacters(t.frames()), /Search: JkL/);
  t.input.write('\x1b');
  await new Promise(resolve => setTimeout(resolve, 80));
  assert.equal(t.output.listenerCount('resize') > 0, true);
  assert.match(stripVTControlCharacters(t.frames()), /Search: ▏/);
  t.input.write('\x1b');
  assert.equal(await t.pending, null);
  assert.equal(t.input.listenerCount('keypress'), 0);
  assert.equal(t.output.listenerCount('resize'), 0);
});
test('Empty Enter stays active, search and backspace reveal collapsed items, then selection submits', async () => {
  const t = terminal();
  t.input.write('\ritem-0x\x7f\x1b[B\x1b[B\x1b[B \r');
  assert.deepEqual(Array.from(await t.pending), [inventory[0].id]);
  assert.match(stripVTControlCharacters(t.frames()), /Select at least one item/);
});
test('Ctrl-C cancels during search and preserves prior raw mode', async () => {
  const t = terminal({ raw: true });
  t.input.write('item\x03');
  assert.equal(await t.pending, null);
  assert.equal(t.input.isRaw, true);
  assert.equal(t.input.isPaused(), true);
  assert.equal(t.input.listenerCount('keypress'), 0);
});
test('EOF cancels and removes terminal and stream listeners', async () => {
  const t = terminal();
  t.input.end();
  assert.equal(await t.pending, null);
  assert.equal(t.input.isRaw, false);
  assert.equal(t.input.listenerCount('keypress'), 0);
  assert.equal(t.input.listenerCount('error'), 0);
  assert.equal(t.input.listenerCount('close'), 0);
  assert.equal(t.output.listenerCount('resize'), 0);
});
test('new dependencies resolve without appearing as uninstalled choices', async () => {
  const full = inventory.slice(0, 2).map(item => ({ ...item }));
  full[0].requires = [full[1].id];
  const tree = createTree([full[0]], [full[0].id], ['general'], false, full);
  assert.deepEqual([...tree.selected].sort(), full.map(item => item.id).sort());
  assert.equal(tree.nodes.some(node => node.id === full[1].id), false);
  assert.match(stripVTControlCharacters(renderTree(tree, 'Update', 24, 120)), /New required items included: z-item-1/);
  require('../../src/kit-engine/ui/resource-tree').handleKey(tree, ' ', { name: 'space' });
  assert.equal(tree.selected.size, 0);
  const input = new PassThrough(), output = new PassThrough();
  output.resume();
  const pending = promptTree({ inventory: [full[0]], dependencyInventory: full,
    initial: [full[0].id], message: 'Update', input, output });
  input.write('\r');
  assert.deepEqual(Array.from(await pending), full.map(item => item.id).sort());
});

test('Stream errors reject after Clack cancellation restores terminal state', async () => {
  const t = terminal();
  const rejected = assert.rejects(t.pending, /fixture stream error/);
  t.input.emit('error', new Error('fixture stream error'));
  await rejected;
  assert.equal(t.input.isRaw, false);
  assert.equal(t.input.listenerCount('keypress'), 0);
  assert.equal(t.output.listenerCount('resize'), 0);
});
