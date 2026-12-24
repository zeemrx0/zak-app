/**
 * ship-kit.cjs integration — the destructive-safety guarantees: symlinked-root
 * refusal, uninstall never removing the root or a drifted file, user-file
 * survival across install/update/uninstall, and flag validation.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { sandbox, ship, installed, cleanup } = require('./helpers/ship-sandbox.cjs');

test('a symlinked .claude/ root is refused, writing nothing', () => {
  const t = sandbox();
  const away = fs.mkdtempSync(path.join(require('os').tmpdir(), 'z-away-'));
  try {
    fs.symlinkSync(away, path.join(t, '.claude'));
    const r = ship(t);
    assert.equal(r.code, 1);
    assert.match(r.out, /unsafe target root/);
    assert.deepEqual(fs.readdirSync(away), [], 'nothing written through the symlink');
  } finally { cleanup(t, away); }
});

test('user files survive install, update, and uninstall', () => {
  const t = sandbox();
  try {
    ship(t);
    fs.writeFileSync(installed(t, 'z-project.json'), '{"odin":false}\n');
    fs.writeFileSync(installed(t, 'rules/house-style.md'), '# my house style\n');
    assert.equal(ship(t, ['--update']).code, 0);
    assert.ok(fs.existsSync(installed(t, 'z-project.json')), 'marker survives update');
    assert.ok(fs.existsSync(installed(t, 'rules/house-style.md')), 'unowned rule survives update');
    assert.equal(ship(t, ['--uninstall']).code, 0);
    assert.ok(fs.existsSync(installed(t, 'z-project.json')), 'marker survives uninstall');
    assert.ok(fs.existsSync(installed(t, 'rules/house-style.md')), 'unowned rule survives uninstall');
    assert.ok(!fs.existsSync(installed(t, 'zak-lock-z-agent-kit.json')), 'lock removed on uninstall');
    assert.ok(fs.existsSync(path.join(t, '.claude')), '.claude root itself is never removed');
  } finally { cleanup(t); }
});

test('uninstall keeps a drifted managed file, never deleting it', () => {
  const t = sandbox();
  try {
    ship(t, ['--kit', 'general,unity']);
    fs.appendFileSync(installed(t, 'rules/z-unity-core.md'), '\nUSER EDIT\n');
    const r = ship(t, ['--uninstall']);
    assert.equal(r.code, 2, r.out);
    assert.ok(fs.existsSync(installed(t, 'rules/z-unity-core.md')), 'drifted file kept');
    assert.ok(!fs.existsSync(installed(t, 'rules/z-unity-code-conventions.md')), 'clean managed file removed');
    assert.ok(fs.existsSync(installed(t, 'zak-lock-z-agent-kit.json')), 'ownership evidence retained for the edited file');
  } finally { cleanup(t); }
});

test('a corrupt lock is fatal and --force cannot rebuild it', () => {
  const t = sandbox();
  try {
    ship(t);
    fs.writeFileSync(installed(t, 'zak-lock-z-agent-kit.json'), '{ this is not json');
    assert.equal(ship(t, ['--check']).code, 1);
    const r = ship(t, ['--force']);
    assert.equal(r.code, 1, r.out);
    assert.equal(fs.readFileSync(installed(t, 'zak-lock-z-agent-kit.json'), 'utf8'), '{ this is not json', 'corrupt lock left for manual recovery');
  } finally { cleanup(t); }
});

test('bad flags and conflicting modes exit 1', () => {
  const t = sandbox();
  try {
    assert.equal(ship(t, ['--bogus']).code, 1);
    assert.equal(ship(t, ['--check', '--uninstall']).code, 1);
  } finally { cleanup(t); }
});

test('--dry-run writes nothing', () => {
  const t = sandbox();
  try {
    const r = ship(t, ['--dry-run']);
    assert.equal(r.code, 0);
    assert.ok(!fs.existsSync(path.join(t, '.claude')), 'dry-run created no .claude');
  } finally { cleanup(t); }
});
