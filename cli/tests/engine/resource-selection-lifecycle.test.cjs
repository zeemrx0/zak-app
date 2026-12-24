const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture } = require('./helpers/resource-picker-sandbox.cjs');
const { globalTarget } = require('../../src/kit-engine/global/global-targets');
const skill = 'general/skills/z-ste';
for (const host of ['codex', 'claude']) {
  test(`${host}: interactive item selection installs exactly and plain check/update preserves it`, t => {
    const f = fixture(t);
    const result = f.invoke(['--target', host], [skill]);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    const lockPath = path.join(f.project, '.' + host, 'zak-lock-z-agent-kit.json');
    const prior = fs.readFileSync(lockPath);
    const lock = JSON.parse(prior);
    assert.deepEqual(lock.selectedResources, [skill]);
    const skillPath = path.join(f.project, host === 'codex' ? '.agents' : '.' + host, 'skills/z-ste/SKILL.md');
    assert.ok(fs.existsSync(skillPath));
    assert.equal(fs.existsSync(skillPath.replace('z-ste', 'z-codebase-memory')), false);
    assert.equal(f.invoke(['--target', host, '--check', '--json']).status, 0);
    assert.equal(f.invoke(['--target', host, '--update', '--json']).status, 0);
    assert.deepEqual(fs.readFileSync(lockPath), prior);
    assert.equal(f.invoke(['--target', host, '--uninstall', '--json']).status, 0);
    assert.equal(fs.existsSync(skillPath), false);
  });
  test(`${host}: rules and agent identities are individually selectable`, t => {
    const f = fixture(t);
    const ids = ['game-dev/agents/z-game-designer.md', 'general/rules/z-karpathy-coding.md'];
    const result = f.invoke(['--target', host], ids);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    const lock = JSON.parse(fs.readFileSync(path.join(f.project, '.' + host, 'zak-lock-z-agent-kit.json')));
    assert.deepEqual(lock.selectedResources, ids);
    assert.ok(Object.keys(lock.files).some(rel => rel.includes('z-game-designer')));
    assert.ok(Object.keys(lock.files).some(rel => rel.includes('z-karpathy-coding')));
    assert.equal(Object.keys(lock.files).some(rel => rel.includes('z-game-vfx-artist')), false);
    assert.equal(Object.keys(lock.files).some(rel => rel.includes('z-ste')), false);
  });
  test(`${host}: verified partial global selection supplies only its items; tampering blocks writes`, t => {
    const f = fixture(t);
    const result = f.invoke(['--global', '--target', host], [skill]);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    const target = globalTarget(host, f.env);
    const globalLock = path.join(target.rootDir, target.lock);
    const before = fs.readFileSync(globalLock);
    const local = f.invoke(['--target', host, '--kit', 'general', '--json']);
    assert.equal(local.status, 0, local.stderr + local.stdout);
    const skillRoot = path.join(f.project, host === 'codex' ? '.agents' : '.' + host, 'skills');
    assert.equal(fs.existsSync(path.join(skillRoot, 'z-ste/SKILL.md')), false);
    assert.ok(fs.existsSync(path.join(skillRoot, 'z-codebase-memory/SKILL.md')));
    assert.deepEqual(fs.readFileSync(globalLock), before);
    const localLock = path.join(f.project, '.' + host, 'zak-lock-z-agent-kit.json');
    const localBefore = fs.readFileSync(localLock);
    fs.appendFileSync(path.join(target.skillsRoot, 'z-ste/SKILL.md'), '\nuser edit\n');
    const blocked = f.invoke(['--target', host, '--update', '--json']);
    assert.equal(blocked.status, 1, blocked.stderr + blocked.stdout);
    assert.deepEqual(fs.readFileSync(localLock), localBefore);
  });
}
test('Cancellation and dry-run do not write installation files', t => {
  const f = fixture(t);
  assert.equal(f.invoke(['--target', 'claude'], null).status, 130);
  assert.equal(fs.existsSync(path.join(f.project, '.claude')), false);
  assert.equal(f.invoke(['--target', 'claude', '--dry-run'], [skill]).status, 0);
  assert.equal(fs.existsSync(path.join(f.project, '.claude')), false);
});
