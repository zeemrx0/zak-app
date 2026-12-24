const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture } = require('./helpers/resource-picker-sandbox.cjs');
const { globalTarget } = require('../../src/kit-engine/global/global-targets');
const ok = result => { assert.equal(result.status, 0, result.stderr + result.stdout); return result; };
const projectLock = (f, host) => path.join(f.project, '.' + host, 'zak-lock-z-agent-kit.json');
const globalLock = (f, host) => { const t = globalTarget(host, { HOME: f.home }); return path.join(t.rootDir, t.lock); };
const read = file => JSON.parse(fs.readFileSync(file));

for (const scope of [[], ['--global']]) {
  const label = scope.length ? 'global' : 'project';
  const lockOf = (f, host) => (scope.length ? globalLock : projectLock)(f, host);
  test(`${label}: --no-follow on a kit-only follower keeps its files`, t => {
    const f = fixture(t);
    ok(f.invoke([...scope, '--target', 'claude', '--kit', 'general,unity', '--json']));
    ok(f.invoke([...scope, '--target', 'codex', '--follow', 'claude', '--json']));
    const before = read(lockOf(f, 'codex'));
    assert.equal(before.follows, 'claude');
    assert.equal(before.selectedResources, undefined);
    assert.ok(before.kits.includes('unity'));
    const dry = ok(f.invoke([...scope, '--target', 'codex', '--no-follow', '--dry-run', '--json']));
    assert.deepEqual(JSON.parse(dry.stdout).operations, []);
    ok(f.invoke([...scope, '--target', 'codex', '--no-follow', '--json']));
    const after = read(lockOf(f, 'codex'));
    assert.equal(after.follows, undefined);
    assert.deepEqual(Object.keys(after.files), Object.keys(before.files));
    assert.deepEqual(after.kits, before.kits);
    ok(f.invoke([...scope, '--target', 'codex', '--check', '--kit', 'general,unity', '--json']));
  });
}

test('a follower takes the kits the source resolves', t => {
  const f = fixture(t);
  ok(f.invoke(['--target', 'claude', '--kit', 'general,luna', '--json']));
  assert.ok(read(projectLock(f, 'claude')).kits.includes('luna'));
  ok(f.invoke(['--target', 'codex', '--follow', 'claude', '--json']));
  assert.ok(read(projectLock(f, 'codex')).kits.includes('luna'));
  const dry = ok(f.invoke(['--target', 'codex', '--update', '--dry-run', '--follow', 'claude', '--json']));
  assert.equal(dry.stdout.includes('"remove"'), false);
  ok(f.invoke(['--target', 'claude', '--update', '--kit', 'general,luna', '--json']));
  ok(f.invoke(['--target', 'codex', '--update', '--follow', 'claude', '--json']));
  const [claude, follower] = ['claude', 'codex'].map(host => read(projectLock(f, host)));
  assert.equal(follower.follows, 'claude');
  assert.deepEqual(follower.kits, claude.kits);
  assert.deepEqual(follower.selectedResources, claude.selectedResources);
  assert.ok(follower.kits.includes('luna'));
});

test('--no-follow keeps the guidance a project follower inherits from its own global install', t => {
  const f = fixture(t);
  ok(f.invoke(['--global', '--target', 'codex', '--kit', 'general', '--json']));
  ok(f.invoke(['--target', 'claude', '--kit', 'general,unity', '--json']));
  ok(f.invoke(['--target', 'codex', '--follow', 'claude', '--json']));
  const agents = path.join(f.project, '.codex/z-hooks/context/z-agent-kit.md');
  const startup = fs.readFileSync(agents);
  const before = read(projectLock(f, 'codex'));
  assert.equal(before.follows, 'claude');
  const dry = ok(f.invoke(['--target', 'codex', '--no-follow', '--dry-run', '--json']));
  assert.deepEqual(JSON.parse(dry.stdout).operations, []);
  ok(f.invoke(['--target', 'codex', '--no-follow', '--json']));
  const after = read(projectLock(f, 'codex'));
  assert.equal(after.follows, undefined);
  assert.deepEqual(after.files, before.files);
  assert.deepEqual(after.kits, before.kits);
  assert.deepEqual(fs.readFileSync(agents), startup);
});
