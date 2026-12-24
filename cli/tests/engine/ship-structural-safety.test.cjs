const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { sandbox, ship, installed, cleanup } = require('./helpers/ship-sandbox.cjs');

function rejectWithoutMutation(target, args, file, bytes, lockBytes) {
  assert.equal(ship(target, args).code, 1);
  assert.deepEqual(fs.readFileSync(file), bytes);
  const lock = installed(target, 'zak-lock-z-agent-kit.json');
  if (lockBytes) assert.deepEqual(fs.readFileSync(lock), lockBytes);
  else assert.equal(fs.existsSync(lock), false);
}

test('refuses a nested symlink before writing outside its root, even with force', () => {
  const target = sandbox(), outside = sandbox();
  try {
    fs.mkdirSync(installed(target, ''), { recursive: true });
    const sentinel = path.join(outside, 'user.txt'), bytes = Buffer.from('user-owned');
    fs.writeFileSync(sentinel, bytes);
    fs.symlinkSync(outside, installed(target, 'rules'));
    for (const args of [[], ['--force'], ['--update'], ['--dry-run'], ['--check']]) {
      rejectWithoutMutation(target, args, sentinel, bytes);
      assert.equal(fs.existsSync(path.join(outside, 'z-decision-and-delegation.md')), false);
    }
  } finally { cleanup(target, outside); }
});

test('refuses a redirected managed path before update or uninstall deletes outside bytes', () => {
  const target = sandbox(), outside = sandbox();
  try {
    assert.equal(ship(target).code, 0);
    const rel = 'rules/z-decision-and-delegation.md', bytes = fs.readFileSync(installed(target, rel));
    const file = path.join(outside, 'managed.md');
    fs.writeFileSync(file, bytes);
    fs.unlinkSync(installed(target, rel));
    fs.symlinkSync(file, installed(target, rel));
    const lockBytes = fs.readFileSync(installed(target, 'zak-lock-z-agent-kit.json'));
    for (const args of [['--update'], ['--check'], ['--uninstall'], ['--uninstall', '--force']]) {
      rejectWithoutMutation(target, args, file, bytes, lockBytes);
      assert.equal(fs.lstatSync(installed(target, rel)).isSymbolicLink(), true);
    }
  } finally { cleanup(target, outside); }
});

test('preserves a nonempty directory blocking a payload file, even with force', () => {
  const target = sandbox();
  try {
    const blocker = installed(target, 'skills/z-codebase-memory/SKILL.md');
    fs.mkdirSync(blocker, { recursive: true });
    const file = path.join(blocker, 'user-data.txt'), bytes = Buffer.from('irreplaceable');
    fs.writeFileSync(file, bytes);
    for (const args of [[], ['--force'], ['--update'], ['--dry-run'], ['--check']]) {
      rejectWithoutMutation(target, args, file, bytes);
      assert.equal(fs.statSync(blocker).isDirectory(), true);
    }
  } finally { cleanup(target); }
});

test('rejects prior-lock descendants that redefine a desired file as a directory', () => {
  const target = sandbox();
  try {
    assert.equal(ship(target).code, 0);
    const rel = 'skills/z-codebase-memory/SKILL.md';
    const blocker = installed(target, rel);
    fs.unlinkSync(blocker);
    fs.mkdirSync(blocker);
    const file = path.join(blocker, 'user-data.txt'), bytes = Buffer.from('edited user data');
    fs.writeFileSync(file, bytes);
    const lockPath = installed(target, 'zak-lock-z-agent-kit.json');
    const lock = JSON.parse(fs.readFileSync(lockPath));
    lock.files[rel + '/user-data.txt'] = { ...lock.files[rel], hash: 'sha256:' + '0'.repeat(64) };
    const lockBytes = Buffer.from(JSON.stringify(lock, null, 2) + '\n');
    fs.writeFileSync(lockPath, lockBytes);
    for (const args of [['--update'], ['--update', '--force'], ['--uninstall']]) {
      rejectWithoutMutation(target, args, file, bytes, lockBytes);
      assert.equal(fs.statSync(blocker).isDirectory(), true);
    }
  } finally { cleanup(target); }
});
