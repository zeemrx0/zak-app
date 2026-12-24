const test = require('node:test');
const assert = require('node:assert/strict');
const { PassThrough } = require('node:stream');
const { stripVTControlCharacters } = require('node:util');
const { checkboxList } = require('../../src/zak/ui/checkbox-list');
function terminal(options = {}) {
  const input = new PassThrough(), output = new PassThrough();
  input.pause(); input.setRawMode = mode => { input.isRaw = mode; };
  output.rows = 20; output.columns = 100;
  let text = ''; output.on('data', chunk => { text += chunk; });
  const pending = checkboxList({ message: 'Choose', options: [
    { value: 'claude', label: 'Claude Code' }, { value: 'codex', label: 'Codex', hint: 'code agent' },
  ], input, output, ...options });
  return { input, output, pending, text: () => stripVTControlCharacters(text) };
}
test('flat checkbox tree has circular marks and only a left-side cursor', async () => {
  const f = terminal();
  assert.match(f.text(), /❯ ○ Claude Code/);
  assert.match(f.text(), /○ Codex \(code agent\)/);
  assert.doesNotMatch(f.text(), /‹|[□☐☑◻◼]/);
  f.input.write(' \x1b[B \r');
  assert.deepEqual(await f.pending, ['claude', 'codex']);
  assert.equal(f.input.isRaw, false);
  assert.equal(f.output.listenerCount('resize'), 0);
});
test('no-match search stays active, Escape clears search before cancelling', async () => {
  const f = terminal(); f.input.write('missing');
  assert.match(f.text(), /No matching items/);
  f.input.write('\x1b');
  await new Promise(resolve => setTimeout(resolve, 80));
  assert.match(f.text(), /Search: ▏/);
  f.input.write('\x1b');
  assert.equal(await f.pending, null);
});
test('optional empty selection submits and stream errors restore terminal state', async () => {
  const optional = terminal({ required: false }); optional.input.write('\r');
  assert.deepEqual(await optional.pending, []);
  const f = terminal();
  const rejected = assert.rejects(f.pending, /stream failed/);
  f.output.emit('error', new Error('stream failed'));
  await rejected;
  assert.equal(f.input.isRaw, false);
  assert.equal(f.output.listenerCount('resize'), 0);
});
