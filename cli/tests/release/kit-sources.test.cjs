const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { kitSourceCommand } = require('../../src/zak/kit-source-command');
const { readSources, requireSources, addSource } = require('../../src/zak/kit-sources');
const { localSource } = require('../../src/zak/kit-local-source');
const { stateRoot, pinKey, writePin } = require('../../src/zak/kit-source-pins');
const { resolveTarget } = require('../../src/zak/kit-target-locator');
const { writeKit } = require('../kit-fixture.cjs');
function home(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'zak-source-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const kit = writeKit(path.join(root, 'kit'), { name: 'alpha-kit', kits: ['general', 'extra'] });
  const second = writeKit(path.join(root, 'second'), { name: 'beta-kit' });
  return { root, kit, second, vars: { HOME: root } };
}
function capture(t) {
  const lines = [], previous = console.log;
  console.log = message => lines.push(String(message));
  t.after(() => { console.log = previous; });
  return lines;
}
const quiet = { tty: false };
const descriptorOf = (h, name) => resolveTarget({ host: 'claude', scope: 'project', project: h.root, env: h.vars, source: name });
// A pin that records an installed source, enough for the removal guard.
function pin(h, source, state) {
  writePin({ schema: 1, descriptor: descriptorOf(h, source.name), source, state, operation: 'install',
    snapshot: { id: 'a'.repeat(64), tag: 'v1.2.0', files: { 'package.json': 'b'.repeat(64),
      'scripts/ship-kit.cjs': 'c'.repeat(64), 'src/installer/cli/kit-control.js': 'd'.repeat(64) } } }, h.vars);
}
test('source add stores a relative or absolute folder under its package name', async t => {
  const h = home(t); capture(t);
  assert.equal(await kitSourceCommand(['add', 'kit'], h.vars, { ...quiet, cwd: h.root }), 0);
  assert.deepEqual(readSources(h.vars), [{ name: 'alpha-kit', kind: 'local', path: h.kit }]);
  assert.equal(await kitSourceCommand(['add', h.second], h.vars, { ...quiet, cwd: '/' }), 0);
  assert.deepEqual(readSources(h.vars).map(source => source.name), ['alpha-kit', 'beta-kit']);
  assert.equal(fs.statSync(path.join(stateRoot(h.vars), 'sources.json')).mode & 0o777, 0o600);
});
test('source add rejects an invalid folder, a duplicate name, a duplicate path and a protocol below 2', async t => {
  const h = home(t); capture(t);
  const deps = { ...quiet, cwd: h.root };
  await assert.rejects(kitSourceCommand(['add', h.root], h.vars, deps), /not a kit source/);
  await assert.rejects(kitSourceCommand(['add', 'missing'], h.vars, deps), /not found/);
  const old = writeKit(path.join(h.root, 'old'), { name: 'old-kit', protocol: 1 });
  await assert.rejects(kitSourceCommand(['add', old], h.vars, deps), /control protocol 1; zak requires 2/);
  const empty = writeKit(path.join(h.root, 'empty'), { name: 'empty-kit', kits: [] });
  await assert.rejects(kitSourceCommand(['add', empty], h.vars, deps), /has no kits/);
  const bad = writeKit(path.join(h.root, 'bad'), { name: 'bad-kit' });
  fs.writeFileSync(path.join(bad, 'kits/general/kit.json'), '{"schema":2}');
  await assert.rejects(kitSourceCommand(['add', bad], h.vars, deps), /invalid kits\/general\/kit\.json/);
  assert.equal(await kitSourceCommand(['add', h.kit], h.vars, deps), 0);
  await assert.rejects(kitSourceCommand(['add', h.kit], h.vars, deps), /name already registered: alpha-kit/);
  writeKit(h.kit, { name: 'renamed-kit' });
  await assert.rejects(kitSourceCommand(['add', h.kit], h.vars, deps), /path already registered/);
  writeKit(h.kit, { name: 'alpha-kit', kits: ['general', 'extra'] });
  const clone = writeKit(path.join(h.root, 'clone'), { name: 'alpha-kit' });
  await assert.rejects(kitSourceCommand(['add', clone], h.vars, deps), /name already registered: alpha-kit/);
  assert.equal(readSources(h.vars).length, 1);
  for (const args of [['add', 'a', 'b'], ['add', '--json'], ['remove'], ['remove', 'a', 'b'], ['bogus'], ['list', 'x'], ['add']])
    await assert.rejects(kitSourceCommand(args, h.vars, deps), /usage: zak kit source/);
});
test('source list prints text and the JSON shape, and keeps a broken folder with its error', async t => {
  const h = home(t), lines = capture(t);
  assert.equal(await kitSourceCommand([], h.vars, quiet), 0);
  assert.deepEqual(lines.splice(0), ['Kit sources: not set; add one with zak kit source add <path>']);
  addSource(h.kit, h.vars); addSource(h.second, h.vars);
  assert.equal(await kitSourceCommand(['list'], h.vars, quiet), 0);
  assert.deepEqual(lines.splice(0), [`alpha-kit  ${h.kit}  v1.2.0  kits: extra, general`, `beta-kit  ${h.second}  v1.2.0  kits: general`]);
  fs.rmSync(h.second, { recursive: true });
  assert.equal(await kitSourceCommand(['list', '--json'], h.vars, quiet), 0);
  assert.deepEqual(JSON.parse(lines.pop()), { schema: 1, sources: [
    { name: 'alpha-kit', path: h.kit, version: '1.2.0', error: null, kits: [
      { id: 'extra', name: 'extra kit', description: 'extra description' },
      { id: 'general', name: 'general kit', description: 'general description' }] },
    { name: 'beta-kit', path: h.second, version: null, kits: [], error: `local kit folder not found: ${h.second}` }] });
});
test('source remove deletes an entry unless kits of that source are installed', async t => {
  const h = home(t); capture(t);
  const source = addSource(h.kit, h.vars); addSource(h.second, h.vars);
  pin(h, localSource(h.kit), 'installed');
  await assert.rejects(kitSourceCommand(['remove', 'alpha-kit'], h.vars, quiet), /uninstall the kits of alpha-kit first/);
  assert.equal(await kitSourceCommand(['remove', 'beta-kit'], h.vars, quiet), 0);
  assert.deepEqual(readSources(h.vars), [source]);
  await assert.rejects(kitSourceCommand(['remove', 'beta-kit'], h.vars, quiet), /unknown kit source: beta-kit/);
  fs.unlinkSync(path.join(stateRoot(h.vars), pinKey(descriptorOf(h, 'alpha-kit')) + '.json'));
  assert.equal(await kitSourceCommand(['remove', 'alpha-kit'], h.vars, quiet), 0);
  assert.deepEqual(readSources(h.vars), []);
});
test('interactive source add prompts for the path and honors cancel', async t => {
  const h = home(t); capture(t);
  let initial;
  const prompt = { async promptKitPath({ initialValue, validate }) {
    initial = initialValue;
    assert.match(validate(h.root), /not a kit source/); assert.equal(validate(h.kit), undefined); return h.kit; } };
  assert.equal(await kitSourceCommand(['add'], h.vars, { tty: true, cwd: h.root, prompt: () => prompt, defaultLocalPath: () => '/default' }), 0);
  assert.equal(initial, '/default');
  assert.equal(readSources(h.vars)[0].path, h.kit);
  assert.equal(await kitSourceCommand(['add'], h.vars, { tty: true, cwd: h.root, prompt: () => ({ async promptKitPath() { return null; } }) }), 130);
  assert.equal(readSources(h.vars).length, 1);
});
test('local sources derive their channel from the kit version and carry the package name', t => {
  const h = home(t);
  assert.deepEqual(localSource(h.kit), { name: 'alpha-kit', repository: 'fixture/alpha-kit', transport: 'local', channel: 'stable', distribution: 'local', path: h.kit });
  writeKit(h.kit, { name: 'alpha-kit', version: '1.3.0-beta.2' });
  assert.equal(localSource(h.kit).channel, 'beta');
  writeKit(h.kit, { name: 'Not_Valid' });
  assert.throws(() => localSource(h.kit), /not a kit source/);
});
test('an empty registry explains the replaced single-source setting when its file remains', t => {
  const h = home(t);
  assert.throws(() => requireSources(h.vars), { message: 'add a kit source: zak kit source add <path>' });
  fs.mkdirSync(stateRoot(h.vars, true), { recursive: true });
  fs.writeFileSync(path.join(stateRoot(h.vars), 'source-preference.json'), JSON.stringify({ schema: 1, kind: 'local', path: h.kit }), { mode: 0o600 });
  assert.throws(() => requireSources(h.vars), { message: 'the single kit source setting was replaced; run zak kit source add <path>' });
  addSource(h.kit, h.vars);
  assert.equal(requireSources(h.vars).length, 1);
});
test('a malformed registry fails closed', t => {
  const h = home(t);
  fs.mkdirSync(stateRoot(h.vars, true), { recursive: true });
  const file = path.join(stateRoot(h.vars), 'sources.json');
  for (const value of [{ schema: 2, sources: [] }, { schema: 1, sources: [{ name: 'Bad', kind: 'local', path: '/x' }] },
    { schema: 1, sources: [{ name: 'a-kit', kind: 'local', path: 'relative' }] },
    { schema: 1, sources: [{ name: 'a-kit', kind: 'local', path: '/x' }, { name: 'a-kit', kind: 'local', path: '/y' }] }]) {
    fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
    assert.throws(() => readSources(h.vars), /invalid kit source registry/);
  }
});
