const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture } = require('./helpers/resource-picker-sandbox.cjs');
const { globalTarget } = require('../../src/kit-engine/global/global-targets');
const skill = 'general/skills/z-ste';
const other = 'general/skills/z-codebase-memory';
const lockOf = (f, host) => path.join(f.project, '.' + host, 'zak-lock-z-agent-kit.json');
const skillDir = (f, host) => path.join(f.project, host === 'codex' ? '.agents' : '.' + host, 'skills');
for (const host of ['codex', 'claude']) {
  test(`${host}: --select installs the closure and plain check/update keep it byte-identical`, t => {
    const f = fixture(t);
    const result = f.invoke(['--target', host, '--select', skill, '--json']);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    const lock = JSON.parse(fs.readFileSync(lockOf(f, host)));
    assert.deepEqual(lock.selectedResources, [skill]);
    assert.ok(fs.existsSync(path.join(skillDir(f, host), 'z-ste/SKILL.md')));
    assert.equal(fs.existsSync(path.join(skillDir(f, host), 'z-codebase-memory')), false);
    const before = fs.readFileSync(lockOf(f, host));
    assert.equal(f.invoke(['--target', host, '--check', '--json']).status, 0);
    assert.equal(f.invoke(['--target', host, '--update', '--json']).status, 0);
    assert.deepEqual(fs.readFileSync(lockOf(f, host)), before);
  });
  test(`${host}: --select is repeatable and a later --select replaces the saved items`, t => {
    const f = fixture(t);
    assert.equal(f.invoke(['--target', host, '--select', skill, '--select', other, '--json']).status, 0);
    assert.deepEqual(JSON.parse(fs.readFileSync(lockOf(f, host))).selectedResources, [other, skill].sort());
    assert.equal(f.invoke(['--target', host, '--update', '--select', other, '--json']).status, 0);
    assert.deepEqual(JSON.parse(fs.readFileSync(lockOf(f, host))).selectedResources, [other]);
    assert.equal(fs.existsSync(path.join(skillDir(f, host), 'z-ste/SKILL.md')), false);
  });
  test(`${host}: global --select installs only the listed item in a disposable home`, t => {
    const f = fixture(t);
    const result = f.invoke(['--global', '--target', host, '--select', skill, '--json']);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    const target = globalTarget(host, { HOME: f.home });
    const lock = JSON.parse(fs.readFileSync(path.join(target.rootDir, target.lock)));
    assert.deepEqual(lock.selectedResources, [skill]);
    assert.equal(f.invoke(['--global', '--target', host, '--check', '--json']).status, 0);
  });
}
test('invalid combinations and unknown items exit 1 and write nothing', t => {
  const f = fixture(t);
  const cases = [
    ['--select', skill, '--kit', 'general'],
    ['--select', skill, '--no-kit', 'unity'],
    ['--select', ''],
    ['--select'],
    ['--select', skill, '--check'],
    ['--select', skill, '--uninstall'],
    ['--select', 'general/skills/z-does-not-exist'],
    ['--select', 'not-an-id'],
  ];
  for (const flags of cases) {
    const result = f.invoke(['--target', 'claude', ...flags, '--json']);
    assert.equal(result.status, 1, flags.join(' ') + result.stdout + result.stderr);
    assert.equal(fs.existsSync(path.join(f.project, '.claude')), false, flags.join(' '));
  }
  const empty = f.invoke(['--target', 'claude', '--select', '', '--json']);
  assert.match(empty.stderr, /--select needs at least one item/);
});
test('--follow and --no-follow validate their combinations', t => {
  const f = fixture(t);
  for (const flags of [
    ['--target', 'claude', '--follow', 'claude'],
    ['--target', 'claude,codex', '--follow', 'claude'],
    ['--follow', 'claude'],
    ['--target', 'codex', '--follow', 'other'],
    ['--target', 'codex', '--follow', 'claude', '--no-follow'],
    ['--target', 'codex', '--follow', 'claude', '--uninstall'],
  ]) assert.equal(f.invoke([...flags, '--json']).status, 1, flags.join(' '));
  assert.equal(fs.existsSync(path.join(f.project, '.codex')), false);
});
test('--inventory needs --json and --target and rejects other flags', t => {
  const f = fixture(t);
  for (const flags of [
    ['--inventory', '--target', 'claude'],
    ['--inventory', '--json'],
    ['--inventory', '--json', '--target', 'claude', '--update'],
    ['--inventory', '--json', '--target', 'claude', '--select', skill],
    ['--inventory', '--json', '--target', 'claude', '--kit', 'general'],
    ['--inventory', '--json', '--target', 'codex', '--follow', 'claude'],
  ]) assert.equal(f.invoke(flags).status, 1, flags.join(' '));
});
