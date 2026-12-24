const test = require('node:test');
const assert = require('node:assert/strict');
const { PassThrough } = require('node:stream');
const { checkboxList } = require('../../src/zak/ui/checkbox-list');
for (const cancel of [false, true]) test(`tree restores initially flowing input after ${cancel ? 'cancel' : 'submit'}`, async () => {
  const input = new PassThrough(), output = new PassThrough();
  input.resume(); input.setRawMode = mode => { input.isRaw = mode; }; output.resume();
  assert.equal(input.readableFlowing, true);
  const pending = checkboxList({ message: 'Select', options: [{ value: 'claude', label: 'Claude Code' }], input, output });
  input.write(cancel ? '\x03' : ' \r');
  assert.deepEqual(await pending, cancel ? null : ['claude']);
  assert.equal(input.readableFlowing, true);
  assert.equal(input.isRaw, false);
  assert.equal(input.listenerCount('keypress'), 0);
});
