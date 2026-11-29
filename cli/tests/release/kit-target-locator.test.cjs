const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const locator = require('../../src/zak/kit-target-locator');
const { syncTargetLocator } = require('../../scripts/build/sync-target-locator.cjs');
function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'zak-target-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}
test('authoritative cross-check is explicit, not a standalone checkout dependency',
  { skip: !process.env.ZAK_TARGET_CONTRACT_SOURCE }, t => {
    const source = process.env.ZAK_TARGET_CONTRACT_SOURCE;
    syncTargetLocator({ source, check: true });
    const authoritative = require(source), root = fixture(t);
    for (const host of ['codex', 'claude']) for (const scope of ['project', 'global']) {
      for (const env of [{ HOME: root }, { HOME: root, CLAUDE_CONFIG_DIR: path.join(root, 'claude-override') },
        { HOME: root, CODEX_HOME: path.join(root, 'codex-override') }]) {
        const options = { host, scope, project: root, env, source: 'z-agent-kit' };
        assert.deepEqual(locator.resolveTarget(options), authoritative.resolveTarget(options));
      }
    }
  });
test('all hosts use expected project/global paths including Codex split roots', t => {
  const root = fixture(t), env = { HOME: root };
  const globalRoots = { codex: '.codex', claude: '.claude' };
  for (const host of ['codex', 'claude']) for (const scope of ['project', 'global']) {
    const actual = locator.resolveTarget({ host, scope, project: root, env, source: 'z-agent-kit' });
    const control = path.join(root, scope === 'project' ? '.' + host : globalRoots[host]);
    assert.equal(actual.project, scope === 'global' ? null : root);
    assert.equal(actual.controlRoot, control);
    assert.equal(actual.skillsRoot, host === 'codex' ? path.join(root, '.agents/skills') : path.join(control, 'skills'));
    assert.equal(actual.lockPath, path.join(control, 'zak-lock-z-agent-kit.json'));
    assert.ok(Object.isFrozen(actual));
  }
});
test('global pin descriptor is independent of cwd and project input', t => {
  const root = fixture(t), env = { HOME: root };
  for (const host of ['codex', 'claude']) {
    assert.deepEqual(locator.resolveTarget({ host, scope: 'global', project: '/first', env, source: 'z-agent-kit' }),
      locator.resolveTarget({ host, scope: 'global', project: '/second', env, source: 'z-agent-kit' }));
  }
});
test('profile and root overrides retain exact documented paths', t => {
  const root = fixture(t);
  const cases = [
    ['codex', { HOME: root, CODEX_HOME: path.join(root, 'codex-override') }, 'codex-override'],
    ['claude', { HOME: root, CLAUDE_CONFIG_DIR: path.join(root, 'claude-override') }, 'claude-override']
  ];
  for (const [host, env, expected] of cases)
    assert.equal(locator.resolveTarget({ host, scope: 'global', env, source: 'z-agent-kit' }).controlRoot, path.join(root, expected));
});
test('canonical target lookup rejects symlink roots, files, relative overrides, and invalid scope', t => {
  const root = fixture(t), link = path.join(root, 'link');
  fs.symlinkSync(root, link);
  assert.throws(() => locator.resolveTarget({ host: 'claude', scope: 'project', project: link, source: 'z-agent-kit' }), /unsafe/);
  fs.writeFileSync(path.join(root, '.claude'), 'foreign file');
  assert.throws(() => locator.resolveTarget({ host: 'claude', scope: 'project', project: root, source: 'z-agent-kit' }), /unsafe/);
  assert.throws(() => locator.resolveTarget({ host: 'claude', scope: 'global', env: { HOME: root, CLAUDE_CONFIG_DIR: '../outside' }, source: 'z-agent-kit' }), /absolute/);
  assert.throws(() => locator.resolveTarget({ host: 'claude', scope: 'invalid', project: root, source: 'z-agent-kit' }), /scope/);
});
test('filesystem roots cannot be host control roots', t => {
  const root = fixture(t);
  assert.throws(() => locator.resolveTarget({ host: 'claude', scope: 'global', env: { HOME: root, CLAUDE_CONFIG_DIR: path.parse(root).root }, source: 'z-agent-kit' }), /unsafe|filesystem/);
});
test('missing targets under foreign-owned ancestors cannot qualify', t => {
  if (!process.getuid) return t.skip('UID ownership unavailable on this platform');
  const root = fixture(t), lstat = fs.lstatSync;
  fs.lstatSync = function(value, ...args) {
    const stat = lstat.call(fs, value, ...args);
    return value === root ? { uid: process.getuid() + 1, mode: stat.mode,
      isSymbolicLink: () => false, isDirectory: () => true } : stat;
  };
  try { assert.throws(() => locator.resolveTarget({ host: 'claude', scope: 'global', env: { HOME: root }, source: 'z-agent-kit' }), /ownership/); }
  finally { fs.lstatSync = lstat; }
});
test('removed OMP and Pi hosts are not resolvable targets', () => {
  for (const host of ['omp', 'pi']) assert.throws(() => locator.resolveTarget({ host, scope: 'global', env: { HOME: '/' }, source: 'z-agent-kit' }), /unsupported host/);
});
test('each kit source resolves its own lock and a source name is required', t => {
  const root = fixture(t), env = { HOME: root };
  const first = locator.resolveTarget({ host: 'claude', scope: 'project', project: root, env, source: 'alpha' });
  const second = locator.resolveTarget({ host: 'claude', scope: 'project', project: root, env, source: 'beta' });
  assert.equal(path.basename(first.lockPath), 'zak-lock-alpha.json');
  assert.equal(path.basename(second.lockPath), 'zak-lock-beta.json');
  assert.equal(first.controlRoot, second.controlRoot);
  assert.throws(() => locator.resolveTarget({ host: 'claude', scope: 'project', project: root, env }), /invalid kit source name/);
  assert.throws(() => locator.resolveTarget({ host: 'claude', scope: 'project', project: root, env, source: 'Bad_Name' }), /invalid kit source name/);
  assert.deepEqual(locator.LEGACY_LOCK_NAMES, ['zak-lock.json', 'z-lock.json', 'z-global-lock.json']);
});
