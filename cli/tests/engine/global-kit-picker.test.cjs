const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { transformSync } = require('esbuild');
const { runInNewContext } = require('node:vm');
const UI = path.resolve(__dirname, '../../src/kit-engine/ui');
function load(file, require) {
  const module = { exports: {} };
  runInNewContext(transformSync(fs.readFileSync(path.join(UI, file), 'utf8'), { format: 'cjs' }).code,
    { module, require });
  return module.exports;
}
const selection = load('kit-selection.js');
for (const kit of ['general', 'game-dev', 'unity', 'supercent', 'luna']) {
  test(`picker accepts standalone ${kit} inventory and starts empty`, async () => {
    assert.deepEqual(Array.from(selection.kitOptions([kit]), option => option.id), [kit]);
    const prompts = { isCancel: () => false, log: { info() {}, error() {} },
      multiselect: async prompt => {
        assert.deepEqual(Array.from(prompt.initialValues), []);
        assert.equal(prompt.required, true);
        return [kit];
      } };
    const picker = load('kit-picker.jsx', id => id === '../../zak/ui/checkbox-list.js' ? { checkboxList: prompts.multiselect } : id === '@clack/prompts' ? prompts
      : id === './kit-selection.js' ? selection : { clean: x => x, HOST_LABELS: {} });
    const chosen = await picker.selectKits({ kits: [kit], targets: ['claude'], scope: 'Global' });
    assert.deepEqual(Array.from(chosen), [kit]);
  });
}
test('project picker starts with nothing selected', async () => {
  const prompts = { isCancel: () => false, log: { info() {}, error() {} },
    multiselect: async prompt => {
      assert.deepEqual(Array.from(prompt.initialValues), []);
      return ['general'];
    } };
  const picker = load('kit-picker.jsx', id => id === '../../zak/ui/checkbox-list.js' ? { checkboxList: prompts.multiselect } : id === '@clack/prompts' ? prompts
    : id === './kit-selection.js' ? selection : { clean: x => x, HOST_LABELS: {} });
  await picker.selectKits({ kits: ['general', 'unity'], targets: ['claude'], scope: 'Project' });
});
