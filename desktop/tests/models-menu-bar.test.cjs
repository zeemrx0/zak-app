const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { setImmediate: nextTurn } = require('node:timers/promises');
const vm = require('node:vm');
const modelDraft = require('../ui/models-draft.js');

const saved = {
  apiVersion: 2, hash: 'new', agents: [], effectiveProfile: 'Default',
  config: { activeProfile: 'Work', profiles: { Default: {}, Work: {}, Shell: {} } },
};

// Exercise the actual menu bar listener with the editor unmounted and a controllable IPC read.
function editor(helperPath = 'z-delegate.cjs') {
  const reads = [], previews = [];
  const zak = {
    pages: {}, state: {}, errText: error => error.message,
    invoke(command, args) {
      if (command === 'models_state') {
        const read = Promise.withResolvers();
        reads.push(read);
        return read.promise;
      }
      if (command === 'tool_status') return { node: { path: 'node' }, z_delegate: { path: helperPath } };
      assert.equal(command, 'models_preview');
      previews.push(args.request);
      return { status: 200, body: { config: saved.config } };
    },
  };
  let changed;
  const event = { async listen(name, callback) {
    assert.equal(name, 'agent-profile-changed');
    changed = callback;
  } };
  const context = vm.createContext({
    window: { addEventListener() {}, __TAURI__: { event } }, document: { addEventListener() {} },
    zak, modelDraft, clearTimeout, console,
  });
  for (const file of ['models-picker.js', 'models.js']) {
    vm.runInContext(readFileSync(require.resolve('../ui/' + file), 'utf8'), context, { filename: file });
  }
  const state = zak.pages.models.state;
  Object.assign(state, { status: 'ready', profile: 'Default', data: { hash: 'old' } });
  return { changed, state, reads, previews };
}

test('a clean view change during menu bar refresh previews the latest view with the new hash', async () => {
  const { changed, state, reads, previews } = editor();
  changed();
  state.profile = 'Shell';
  state.revision++;
  reads[0].resolve(saved);
  await nextTurn();
  assert.equal(state.banner, null);
  assert.equal(state.data.hash, 'new');
  assert.equal(state.profile, 'Shell');
  assert.equal(state.data.config.activeProfile, 'Work');
  assert.equal(state.data.effectiveProfile, 'Default');
  assert.equal(previews.length, 1);
  assert.equal(previews[0].profile, 'Shell');
  assert.equal(previews[0].baseHash, 'new');
});

test('a menu bar change during startup reports an old or missing helper without previewing', async () => {
  for (const missing of [false, true]) {
    const { changed, state, reads, previews } = editor(missing ? null : 'z-delegate.cjs');
    state.status = 'loading';
    state.data = null;
    changed();
    if (missing) reads[0].reject(new Error('z-delegate.cjs not found'));
    else reads[0].resolve({ apiVersion: 1, agents: [] });
    await nextTurn();
    assert.equal(state.status, 'error');
    assert.match(state.error, missing ? /not found/ : /API v2/);
    assert.equal(state.missing.length, missing ? 1 : 0);
    assert.equal(previews.length, 0);
  }
});

test('a draft or invalid edit made during menu bar refresh keeps its original base', async () => {
  for (const edit of [{ ops: [{ op: 'setActiveProfile', profile: 'Shell' }] }, { invalidEdit: { name: 'agent' } }]) {
    const { changed, state, reads, previews } = editor();
    changed();
    Object.assign(state, edit);
    state.revision++;
    reads[0].resolve(saved);
    await nextTurn();
    assert.equal(state.data.hash, 'old');
    assert.equal(state.ops[0] || state.invalidEdit, edit.ops?.[0] || edit.invalidEdit);
    assert.match(state.banner.message, /Revert/);
    assert.equal(previews.length, 0);
  }
});

test('a failed menu bar reload offers a retry and a later change supersedes old reads', async () => {
  const { changed, state, reads, previews } = editor();
  changed();
  reads[0].reject(new Error('Helper unavailable'));
  await nextTurn();
  assert.equal(state.banner.reload, true);
  assert.match(state.banner.message, /Helper unavailable/);
  changed();
  changed();
  reads[2].resolve(saved);
  reads[1].resolve({ ...saved, hash: 'outdated' });
  await nextTurn();
  assert.equal(state.data.hash, 'new');
  assert.equal(state.banner, null);
  assert.equal(previews.length, 1);
});
