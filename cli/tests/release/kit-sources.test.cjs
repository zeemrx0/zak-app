const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { kitSourceCommand } = require('../../src/zak/kit-source-command');
const { readSources, requireSources, addSource, registeredSource } = require('../../src/zak/kit-sources');
const { localSource, readKit, defaultLocalPath, declaresKit } = require('../../src/zak/kit-local-source');
const { stateRoot, pinKey, writePin } = require('../../src/zak/kit-source-pins');
const { resolveTarget } = require('../../src/zak/kit-target-locator');
const { writeKit, writeKitFolder, kitDir } = require('../kit-fixture.cjs');
// Two kit repositories: `repo` holds the general and extra kits, `other` holds its own general kit.
function home(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'zak-source-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repo = writeKit(path.join(root, 'repo'), { name: 'alpha-kit', kits: ['general', 'extra'] });
  const other = writeKit(path.join(root, 'other'), { name: 'beta-kit' });
  return { root, repo, other, general: kitDir(repo, 'general'), extra: kitDir(repo, 'extra'), vars: { HOME: root } };
}
function capture(t) {
  const lines = [], errors = [], log = console.log, error = console.error;
  console.log = message => lines.push(String(message));
  console.error = message => errors.push(String(message));
  t.after(() => { console.log = log; console.error = error; });
  return Object.assign(lines, { errors });
}
const quiet = { tty: false };
const descriptorOf = (h, name) => resolveTarget({ host: 'claude', scope: 'project', project: h.root, env: h.vars, source: name });
// A pin that records an installed source, enough for the removal guard.
function pin(h, source, state) {
  writePin({ schema: 1, descriptor: descriptorOf(h, source.name), source, state, operation: 'install',
    snapshot: { id: 'a'.repeat(64), tag: 'v1.2.0', files: { 'package.json': 'b'.repeat(64),
      'scripts/ship-kit.cjs': 'c'.repeat(64), 'src/installer/cli/kit-control.js': 'd'.repeat(64) } } }, h.vars);
}
test('source add stores a relative or absolute kit folder under the id its z-kit.json declares', async t => {
  const h = home(t); capture(t);
  assert.equal(await kitSourceCommand(['add', 'repo/kits/general'], h.vars, { ...quiet, cwd: h.root }), 0);
  assert.deepEqual(readSources(h.vars), [{ name: 'general', kind: 'local', path: h.general }]);
  assert.equal(await kitSourceCommand(['add', h.extra], h.vars, { ...quiet, cwd: '/' }), 0);
  assert.deepEqual(readSources(h.vars).map(source => source.name), ['general', 'extra']);
  assert.equal(fs.statSync(path.join(stateRoot(h.vars), 'sources.json')).mode & 0o777, 0o600);
});
test('a repository root is not a source, and the refusal names its kit folders', async t => {
  const h = home(t); capture(t);
  await assert.rejects(kitSourceCommand(['add', h.repo], h.vars, { ...quiet, cwd: h.root }),
    { message: `not a kit source: ${h.repo} has no z-kit.json; pick a kit folder: kits/extra, kits/general` });
  await assert.rejects(kitSourceCommand(['add', h.root], h.vars, { ...quiet, cwd: h.root }),
    { message: `not a kit source: ${h.root} has no z-kit.json` });
  assert.deepEqual(readSources(h.vars), []);
});
test('source add refuses a bad folder, a duplicate name or path, and an old installer', async t => {
  const h = home(t); capture(t);
  const deps = { ...quiet, cwd: h.root };
  await assert.rejects(kitSourceCommand(['add', 'missing'], h.vars, deps), /not found/);
  const old = writeKit(path.join(h.root, 'old'), { name: 'old-kit', protocol: 1, kits: ['legacy'] });
  await assert.rejects(kitSourceCommand(['add', kitDir(old, 'legacy')], h.vars, deps), /control protocol 1; zak requires 2/);
  const orphan = writeKitFolder(path.join(h.root, 'loose'), 'loose');
  await assert.rejects(kitSourceCommand(['add', orphan], h.vars, deps), /has no installer/);
  const nested = writeKitFolder(path.join(h.repo, 'kits/group/inner'), 'inner');
  await assert.rejects(kitSourceCommand(['add', nested], h.vars, deps), /must sit directly in/);
  fs.writeFileSync(path.join(h.extra, 'z-kit.json'), '{"schema":2}');
  await assert.rejects(kitSourceCommand(['add', h.extra], h.vars, deps), /invalid z-kit\.json/);
  assert.equal(await kitSourceCommand(['add', h.general], h.vars, deps), 0);
  await assert.rejects(kitSourceCommand(['add', h.general], h.vars, deps), /kit folder already registered as general/);
  await assert.rejects(kitSourceCommand(['add', kitDir(h.other, 'general')], h.vars, deps),
    { message: `a kit source named general is already registered from ${h.general}; remove it first to add ${kitDir(h.other, 'general')}` });
  assert.equal(readSources(h.vars).length, 1);
  for (const args of [['add', '--json'], ['add', 'a', '-x'], ['remove'], ['remove', 'a', 'b'], ['bogus'], ['list', 'x'], ['add']])
    await assert.rejects(kitSourceCommand(args, h.vars, deps), /usage: zak kit source/);
});
test('z-kit.json must declare a valid id, unique within its installer', t => {
  const h = home(t);
  writeKitFolder(h.extra, 'extra', { id: undefined });
  assert.throws(() => readKit(h.extra), /invalid z-kit\.json .*id must match/);
  writeKitFolder(h.extra, 'Bad_Id');
  assert.throws(() => readKit(h.extra), /invalid z-kit\.json .*id must match/);
  writeKitFolder(h.extra, 'general');
  assert.throws(() => readKit(h.general), /kit id general is declared twice in .*: kits\/general and kits\/extra/);
});
test('a kit folder whose name differs from its id is registered under the id', async t => {
  const h = home(t); capture(t);
  const folder = writeKitFolder(path.join(h.repo, 'kits/web-tools'), 'web');
  assert.equal(await kitSourceCommand(['add', folder], h.vars, quiet), 0);
  assert.deepEqual(readSources(h.vars), [{ name: 'web', kind: 'local', path: folder }]);
  assert.equal(localSource(folder).name, 'web');
  assert.equal(declaresKit(h.repo, 'web'), true);
  assert.equal(declaresKit(h.repo, 'web-tools'), false);
});
test('several paths are added one by one; failures are reported per path and exit 1', async t => {
  const h = home(t), out = capture(t);
  const code = await kitSourceCommand(['add', h.general, h.repo, h.extra, 'missing'], h.vars, { ...quiet, cwd: h.root });
  assert.equal(code, 1);
  assert.deepEqual(readSources(h.vars).map(source => source.name), ['general', 'extra']);
  assert.deepEqual(out.splice(0), [`Kit source general added: ${h.general}`, `Kit source extra added: ${h.extra}`]);
  assert.deepEqual(out.errors, [
    `${h.repo}: not a kit source: ${h.repo} has no z-kit.json; pick a kit folder: kits/extra, kits/general`,
    `missing: local kit folder not found: ${path.join(h.root, 'missing')}`,
    '2 of 4 kit folders were not added']);
  out.errors.length = 0;
  assert.equal(await kitSourceCommand(['add', kitDir(h.other, 'general'), h.general], h.vars, { ...quiet, cwd: h.root }), 1);
  assert.equal(out.errors.length, 3);
  assert.equal(await kitSourceCommand(['add', h.repo], h.vars, { ...quiet, cwd: h.root }).catch(error => error.message),
    `not a kit source: ${h.repo} has no z-kit.json; pick a kit folder: kits/extra, kits/general`);
});
test('source list prints text and the JSON shape with one kit per source, and keeps a broken folder with its error', async t => {
  const h = home(t), lines = capture(t);
  assert.equal(await kitSourceCommand([], h.vars, quiet), 0);
  assert.deepEqual(lines.splice(0), ['Kit sources: not set; add one with zak kit source add <path>']);
  addSource(h.general, h.vars);
  assert.equal(await kitSourceCommand(['list'], h.vars, quiet), 0);
  assert.deepEqual(lines.splice(0), [`general  ${h.general}  v1.2.0  general kit`]);
  addSource(h.extra, h.vars);
  fs.rmSync(h.extra, { recursive: true });
  assert.equal(await kitSourceCommand(['list', '--json'], h.vars, quiet), 0);
  assert.deepEqual(JSON.parse(lines.pop()), { schema: 1, sources: [
    { name: 'general', path: h.general, version: '1.2.0', error: null, kits: [
      { id: 'general', name: 'general kit', description: 'general description' }] },
    { name: 'extra', path: h.extra, version: null, kits: [], error: `local kit folder not found: ${h.extra}` }] });
});
test('a registered folder whose id changed is reported and refused', async t => {
  const h = home(t), lines = capture(t);
  const entry = addSource(h.extra, h.vars);
  writeKitFolder(h.extra, 'renamed');
  assert.throws(() => registeredSource(entry, localSource), /now declares id renamed, not extra; remove and add the kit source again/);
  assert.equal(await kitSourceCommand(['list', '--json'], h.vars, quiet), 0);
  assert.match(JSON.parse(lines.pop()).sources[0].error, /now declares id renamed/);
});
test('source remove deletes an entry unless kits of that source are installed', async t => {
  const h = home(t); capture(t);
  const source = addSource(h.general, h.vars); addSource(h.extra, h.vars);
  pin(h, localSource(h.general), 'installed');
  await assert.rejects(kitSourceCommand(['remove', 'general'], h.vars, quiet), /uninstall the kits of general first/);
  assert.equal(await kitSourceCommand(['remove', 'extra'], h.vars, quiet), 0);
  assert.deepEqual(readSources(h.vars), [source]);
  await assert.rejects(kitSourceCommand(['remove', 'extra'], h.vars, quiet), /unknown kit source: extra/);
  fs.unlinkSync(path.join(stateRoot(h.vars), pinKey(descriptorOf(h, 'general')) + '.json'));
  assert.equal(await kitSourceCommand(['remove', 'general'], h.vars, quiet), 0);
  assert.deepEqual(readSources(h.vars), []);
});
test('interactive source add prompts for one path and honors cancel', async t => {
  const h = home(t); capture(t);
  let initial;
  const prompt = { async promptKitPath({ initialValue, validate }) {
    initial = initialValue;
    assert.match(validate(h.repo), /pick a kit folder/); assert.equal(validate(h.general), undefined); return h.general; } };
  assert.equal(await kitSourceCommand(['add'], h.vars, { tty: true, cwd: h.root, prompt: () => prompt, defaultLocalPath: () => '/default' }), 0);
  assert.equal(initial, '/default');
  assert.equal(readSources(h.vars)[0].path, h.general);
  assert.equal(await kitSourceCommand(['add'], h.vars, { tty: true, cwd: h.root, prompt: () => ({ async promptKitPath() { return null; } }) }), 130);
  assert.equal(readSources(h.vars).length, 1);
});
test('the suggested path is the current kit folder or the first kit folder of a repository here', t => {
  const h = home(t);
  assert.equal(defaultLocalPath(h.general), h.general);
  assert.equal(defaultLocalPath(h.repo), h.extra);
  assert.equal(defaultLocalPath(h.root), '');
});
test('local sources take their name from the kit id and their channel from the installer version', t => {
  const h = home(t);
  assert.deepEqual(localSource(h.general), { name: 'general', repository: 'fixture/alpha-kit', transport: 'local', channel: 'stable', distribution: 'local', path: h.general });
  writeKit(h.repo, { name: 'alpha-kit', version: '1.3.0-beta.2', kits: [] });
  assert.equal(localSource(h.extra).channel, 'beta');
});
test('an empty registry explains the replaced single-source setting when its file remains', t => {
  const h = home(t);
  assert.throws(() => requireSources(h.vars), { message: 'add a kit source: zak kit source add <path>' });
  fs.mkdirSync(stateRoot(h.vars, true), { recursive: true });
  fs.writeFileSync(path.join(stateRoot(h.vars), 'source-preference.json'), JSON.stringify({ schema: 1, kind: 'local', path: h.repo }), { mode: 0o600 });
  assert.throws(() => requireSources(h.vars), { message: 'the single kit source setting was replaced; run zak kit source add <path>' });
  addSource(h.general, h.vars);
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

test('relocate preserves order and validates the replacement', async t => {
  const h = home(t), out = capture(t), deps = { ...quiet, cwd: h.root };
  addSource(h.general, h.vars); addSource(h.extra, h.vars);
  const next = kitDir(h.other, 'general');
  pin(h, localSource(h.general), 'installed');
  assert.equal(await kitSourceCommand(['relocate', 'general', next], h.vars, deps), 0);
  assert.deepEqual(readSources(h.vars).map(s => [s.name, s.path]), [['general', next], ['extra', h.extra]]);
  assert.equal(out.pop(), `Kit source general now uses ${next}`);
  assert.equal(await kitSourceCommand(['relocate', 'general', next], h.vars, deps), 0);
  await assert.rejects(kitSourceCommand(['relocate', 'unknown', next], h.vars, deps), /unknown kit source: unknown/);
  await assert.rejects(kitSourceCommand(['relocate', 'general', h.extra], h.vars, deps), /already registered as extra/);
  await assert.rejects(kitSourceCommand(['relocate', 'extra', next], h.vars, deps), /already registered as general/);
  await assert.rejects(kitSourceCommand(['relocate', 'general', 'missing'], h.vars, deps), /not found/);
  await assert.rejects(kitSourceCommand(['relocate', 'general'], h.vars, deps), /usage:/);
  const mismatch = writeKitFolder(path.join(h.other, 'kits/new'), 'new');
  await assert.rejects(kitSourceCommand(['relocate', 'general', mismatch], h.vars, deps), /id new, not general/);
});
