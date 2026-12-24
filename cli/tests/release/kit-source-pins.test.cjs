const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { writePrivate } = require('../../src/zak/kit-private-state');
const { resolveTarget } = require('../../src/kit-engine/shared/target-contract');
const { localTag } = require('../../src/zak/kit-local-source');
const { pinKey, stateRoot, readPin, writePin, removePin, legacyPin, pinsOfSource, lockSources } = require('../../src/zak/kit-source-pins');
function fixture(t) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'zak-pins-')));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const env = { HOME: home }, descriptor = resolveTarget({ host: 'codex', scope: 'project', project: home, env, source: 'fixture-kit' });
  const source = { name: 'fixture-kit', repository: 'official/fixture-kit', transport: 'local', channel: 'local',
    distribution: 'local', path: path.join(home, 'kit') };
  const snapshot = { id: 'a'.repeat(64), tag: localTag('a'.repeat(64)), files: { 'package.json': 'b'.repeat(64),
    'scripts/ship-kit.cjs': 'c'.repeat(64), 'src/installer/cli/kit-control.js': 'd'.repeat(64) } };
  const pin = { schema: 1, state: 'pending', operation: 'install', descriptor, source, snapshot };
  return { env, home, descriptor, pin };
}
test('missing pins read without creating source state or target files', t => {
  const f = fixture(t);
  assert.equal(readPin(f.descriptor, f.env), null);
  assert.equal(fs.existsSync(stateRoot(f.env)), false);
  assert.equal(fs.existsSync(f.descriptor.controlRoot), false);
});
test('pending and completed pins remain private, target-specific, and byte-stable on reads', t => {
  const f = fixture(t); writePin(f.pin, f.env);
  const root = stateRoot(f.env), file = path.join(root, pinKey(f.descriptor) + '.json');
  assert.equal(fs.statSync(root).mode & 0o777, 0o700);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const bytes = fs.readFileSync(file); assert.deepEqual(readPin(f.descriptor, f.env), f.pin);
  assert.deepEqual(fs.readFileSync(file), bytes);
  f.pin.state = 'installed'; writePin(f.pin, f.env);
  assert.equal(readPin(f.descriptor, f.env).state, 'installed');
  removePin(f.descriptor, f.env); assert.equal(readPin(f.descriptor, f.env), null);
});
test('global pins ignore project input while host, scope, and actual roots isolate keys', t => {
  const f = fixture(t), first = resolveTarget({ host: 'codex', scope: 'global', project: '/one', env: f.env, source: 'fixture-kit' });
  const second = resolveTarget({ host: 'codex', scope: 'global', project: '/two', env: f.env, source: 'fixture-kit' });
  assert.equal(pinKey(first), pinKey(second));
  assert.notEqual(pinKey(first), pinKey(f.descriptor));
  assert.notEqual(pinKey(first), pinKey(resolveTarget({ host: 'claude', scope: 'global', env: f.env, source: 'fixture-kit' })));
  assert.notEqual(pinKey(first), pinKey(resolveTarget({ host: 'codex', scope: 'global', env: { HOME: f.home,
    CODEX_HOME: path.join(f.home, 'profile') }, source: 'fixture-kit' })));
});
test('symlinked state, world-readable receipts, and corrupt identities fail closed', t => {
  const f = fixture(t); writePin(f.pin, f.env);
  const file = path.join(stateRoot(f.env), pinKey(f.descriptor) + '.json');
  fs.chmodSync(file, 0o644); assert.throws(() => readPin(f.descriptor, f.env), /permissions/);
  fs.chmodSync(file, 0o600); fs.writeFileSync(file, '{invalid'); assert.throws(() => readPin(f.descriptor, f.env), /invalid/);
  fs.unlinkSync(file); fs.symlinkSync(path.join(f.home, 'outside'), file);
  assert.throws(() => readPin(f.descriptor, f.env), /symlink|unsafe/);
});
test('receipt validation rejects traversal, incompatible protocol, and source conflicts', t => {
  const f = fixture(t);
  for (const pin of [{ ...f.pin, source: { ...f.pin.source, transport: 'curl' } },
    { ...f.pin, source: { ...f.pin.source, name: undefined } },
    { ...f.pin, source: { ...f.pin.source, name: 'Bad_Name' } },
    { ...f.pin, source: { ...f.pin.source, name: 'other-kit' } },
    { ...f.pin, source: { ...f.pin.source, transport: 'curl', distribution: 'public' } },
    { ...f.pin, source: { ...f.pin.source, channel: 'beta' } },
    { ...f.pin, source: { ...f.pin.source, channel: 'remote' } },
    { ...f.pin, snapshot: { ...f.pin.snapshot, tag: localTag('b'.repeat(64)) } },
    { ...f.pin, snapshot: { ...f.pin.snapshot, tag: 'v1.0.0' } },
    { ...f.pin, snapshot: { ...f.pin.snapshot, files: { ...f.pin.snapshot.files, '../escape': 'e'.repeat(64) } } },
    { ...f.pin, snapshot: { ...f.pin.snapshot, files: { 'package.json': 'b'.repeat(64) } } },
    { ...f.pin, descriptor: { ...f.descriptor, project: null } }]) assert.throws(() => writePin(pin, f.env));
});
test('a receipt keyed by an old lock name is reported as a former install and never read as a pin', t => {
  const f = fixture(t);
  assert.equal(legacyPin(f.descriptor, f.env), null);
  const old = { ...f.descriptor, lockPath: path.join(f.descriptor.controlRoot, 'zak-lock.json') };
  assert.throws(() => writePin({ ...f.pin, descriptor: old }, f.env), /invalid installed source identity/);
  writePrivate(path.join(stateRoot(f.env, true), pinKey(old) + '.json'), { schema: 1 });
  assert.equal(legacyPin(f.descriptor, f.env), old.lockPath);
  assert.equal(readPin(f.descriptor, f.env), null);
});
test('pins of a source are found by source name in any state', t => {
  const f = fixture(t);
  assert.deepEqual(pinsOfSource('fixture-kit', f.env), []);
  writePin(f.pin, f.env);
  assert.deepEqual(pinsOfSource('fixture-kit', f.env).map(pin => pin.state), ['pending']);
  assert.deepEqual(pinsOfSource('other-kit', f.env), []);
});
test('concurrent mutations serialize and a pending source survives interruption', t => {
  const f = fixture(t), release = lockSources(f.env);
  try { assert.throws(() => lockSources(f.env), /busy/); writePin(f.pin, f.env); }
  finally { release(); }
  assert.equal(readPin(f.descriptor, f.env).state, 'pending');
  const next = lockSources(f.env); next();
});
test('pins written while local kits had versions stay readable with their channel and v<version> tag', t => {
  const f = fixture(t);
  const legacy = { ...f.pin, source: { ...f.pin.source, channel: 'stable' }, snapshot: { ...f.pin.snapshot, tag: 'v1.0.0' } };
  writePin(legacy, f.env);
  assert.deepEqual(readPin(f.descriptor, f.env), legacy);
  for (const pin of [{ ...legacy, source: { ...legacy.source, channel: 'beta' } },
    { ...legacy, snapshot: { ...legacy.snapshot, tag: localTag('a'.repeat(64)) } }]) assert.throws(() => writePin(pin, f.env), /channel mismatch/);
});
test('a pin of a kit folder names no repository and holds kit files only', t => {
  const f = fixture(t), { repository, ...source } = f.pin.source;
  const pin = { ...f.pin, source, snapshot: { ...f.pin.snapshot, files: { 'kits/fixture-kit/rules/z-a.md': 'b'.repeat(64) } } };
  writePin(pin, f.env);
  assert.deepEqual(readPin(f.descriptor, f.env), pin);
  for (const files of [{}, { ...pin.snapshot.files, 'scripts/run.cjs': 'c'.repeat(64) }])
    assert.throws(() => writePin({ ...pin, snapshot: { ...pin.snapshot, files } }, f.env), /incompatible pinned kit protocol/);
  assert.throws(() => writePin({ ...pin, source: { ...source, channel: 'stable' } }, f.env), /invalid installed source identity/);
});
