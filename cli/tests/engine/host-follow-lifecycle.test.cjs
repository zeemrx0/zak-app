const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture } = require('./helpers/resource-picker-sandbox.cjs');
const skill = 'general/skills/z-ste';
const other = 'general/skills/z-codebase-memory';
const lockPath = (f, host) => path.join(f.project, '.' + host, 'zak-lock-z-agent-kit.json');
const readLock = (f, host) => JSON.parse(fs.readFileSync(lockPath(f, host)));
const editLock = (f, host, change) => fs.writeFileSync(lockPath(f, host), JSON.stringify(change(readLock(f, host)), null, 2) + '\n');
const skillFile = (f, host, name) => path.join(f.project, host === 'codex' ? '.agents' : '.' + host, 'skills', name, 'SKILL.md');
const ok = result => { assert.equal(result.status, 0, result.stderr + result.stdout); return result; };
function linked(t) {
  const f = fixture(t);
  ok(f.invoke(['--target', 'claude', '--select', skill, '--json']));
  ok(f.invoke(['--target', 'codex', '--follow', 'claude', '--json']));
  return f;
}
test('--follow copies the source selection and records the link', t => {
  const f = linked(t);
  const lock = readLock(f, 'codex');
  assert.equal(lock.follows, 'claude');
  assert.deepEqual(lock.selectedResources, [skill]);
  assert.ok(fs.existsSync(skillFile(f, 'codex', 'z-ste')));
  assert.equal(fs.existsSync(skillFile(f, 'codex', 'z-codebase-memory')), false);
  assert.equal(readLock(f, 'claude').follows, undefined);
});
test('--no-follow removes the link and keeps the files', t => {
  const f = linked(t);
  ok(f.invoke(['--target', 'codex', '--no-follow', '--json']));
  const lock = readLock(f, 'codex');
  assert.equal(lock.follows, undefined);
  assert.deepEqual(lock.selectedResources, [skill]);
  assert.ok(fs.existsSync(skillFile(f, 'codex', 'z-ste')));
  ok(f.invoke(['--target', 'codex', '--check', '--json']));
});
test('--follow of an uninstalled host fails, with an explicit list it succeeds', t => {
  const f = fixture(t);
  const failed = f.invoke(['--target', 'codex', '--follow', 'claude', '--json']);
  assert.equal(failed.status, 1);
  assert.match(failed.stderr + failed.stdout, /cannot follow claude: it is not installed here/);
  assert.equal(fs.existsSync(path.join(f.project, '.codex')), false);
  ok(f.invoke(['--target', 'codex', '--follow', 'claude', '--select', skill, '--json']));
  assert.equal(readLock(f, 'codex').follows, 'claude');
  assert.deepEqual(readLock(f, 'codex').selectedResources, [skill]);
});
test('a follow cycle exits 1', t => {
  const f = linked(t);
  editLock(f, 'claude', lock => ({ ...lock, follows: 'codex' }));
  const result = f.invoke(['--target', 'codex', '--check', '--json']);
  assert.equal(result.status, 1);
  assert.match(result.stderr + result.stdout, /follow cycle between claude and codex/);
  const explicit = f.invoke(['--target', 'codex', '--follow', 'claude', '--select', skill, '--json']);
  assert.equal(explicit.status, 1);
});
test('a stored link with the source uninstalled falls back to the own selection', t => {
  const f = linked(t);
  ok(f.invoke(['--target', 'claude', '--uninstall', '--json']));
  ok(f.invoke(['--target', 'codex', '--check', '--json']));
  ok(f.invoke(['--target', 'codex', '--update', '--json']));
  assert.equal(readLock(f, 'codex').follows, 'claude');
  assert.deepEqual(readLock(f, 'codex').selectedResources, [skill]);
});
test('a source selection change reaches the follower on its next run', t => {
  const f = linked(t);
  editLock(f, 'claude', lock => ({ ...lock, selectedResources: [other] }));
  assert.equal(f.invoke(['--target', 'codex', '--check', '--json']).status, 2);
  ok(f.invoke(['--target', 'codex', '--update', '--json']));
  assert.deepEqual(readLock(f, 'codex').selectedResources, [other]);
  assert.equal(readLock(f, 'codex').follows, 'claude');
});
const notice = 'codex no longer follows claude: an explicit selection was given';
for (const [name, flags] of [['--select', ['--select', other]], ['--kit', ['--kit', 'general']]]) {
  test(`link break: ${name} on a follower removes the link and warns once`, t => {
    const f = linked(t);
    const text = ok(f.invoke(['--target', 'codex', ...flags]));
    assert.equal(text.stdout.split(notice).length - 1, 1, text.stdout);
    assert.equal(readLock(f, 'codex').follows, undefined);
    const again = ok(f.invoke(['--target', 'codex', ...flags, '--json']));
    assert.equal(JSON.parse(again.stdout).warnings.includes(notice), false);
  });
  test(`link break: ${name} dry run warns and writes nothing`, t => {
    const f = linked(t);
    const before = fs.readFileSync(lockPath(f, 'codex'));
    const result = ok(f.invoke(['--target', 'codex', ...flags, '--dry-run', '--json']));
    assert.ok(JSON.parse(result.stdout).warnings.includes(notice));
    assert.deepEqual(fs.readFileSync(lockPath(f, 'codex')), before);
  });
}
test('link break: the warning appears in JSON warnings', t => {
  const f = linked(t);
  const result = ok(f.invoke(['--target', 'codex', '--select', other, '--json']));
  assert.deepEqual(JSON.parse(result.stdout).warnings, [notice]);
});
test('--select with --follow keeps the link and prints no notice', t => {
  const f = linked(t);
  const result = ok(f.invoke(['--target', 'codex', '--select', other, '--follow', 'claude', '--json']));
  assert.equal(result.stdout.includes('no longer follows'), false);
  assert.equal(readLock(f, 'codex').follows, 'claude');
  assert.deepEqual(readLock(f, 'codex').selectedResources, [other]);
});
test('global follow resolves from the global source lock in a disposable home', t => {
  const f = fixture(t);
  ok(f.invoke(['--global', '--target', 'claude', '--select', skill, '--json']));
  ok(f.invoke(['--global', '--target', 'codex', '--follow', 'claude', '--json']));
  ok(f.invoke(['--global', '--target', 'codex', '--check', '--json']));
  ok(f.invoke(['--global', '--target', 'codex', '--update', '--json']));
});
test('a source lock edited between plan and apply blocks the follower write', t => {
  const f = linked(t);
  const before = fs.readFileSync(lockPath(f, 'codex'));
  const script = path.join(f.base, 'edit-source.cjs');
  fs.writeFileSync(script, `const state=require(${JSON.stringify(path.join(f.root, 'src/kit-engine/shared/resource-selection-state'))});
const restore=state.restoreSelection;
state.restoreSelection=(args,root)=>{
 const captured=restore(args,root);
 require('node:fs').appendFileSync(${JSON.stringify(lockPath(f, 'claude'))},' ');
 return captured;
};`);
  const result = f.invoke(['--target', 'codex', '--update', '--json'], undefined, script);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.deepEqual(fs.readFileSync(lockPath(f, 'codex')), before);
});
