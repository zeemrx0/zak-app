const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { projectCliEnv } = require('./helpers/project-cli-env.cjs');
const { globalTarget } = require('../../src/kit-engine/global/global-targets');
const { destination } = require('../../src/kit-engine/hosts/shared/host-install-safety');

for (const name of ['codex', 'claude']) {
  test(`${name}: global selection is explicit and each domain inherits independently`, t => {
    const isolated = projectCliEnv();
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'z-independent-')));
    t.after(() => { isolated.cleanup(); fs.rmSync(root, { recursive: true, force: true }); });
    const run = (global, flags = []) => spawnSync(process.execPath, [path.join(__dirname, 'helpers/ship-kit.cjs'),
      ...(global ? ['--global'] : [root]), '--target', name, '--json', ...flags],
    { cwd: root, env: isolated.env, encoding: 'utf8' });
    const target = globalTarget(name, isolated.env);
    const lock = destination(target.rootDir, target, target.lock, true);
    const missing = run(true);
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /no kits selected; pass --kit/);
    assert.equal(fs.existsSync(lock), false, 'no global lock is written without a selection');
    for (const kit of ['unity', 'supercent', 'luna']) {
      const flags = ['--kit', kit];
      const installed = run(true, flags);
      assert.equal(installed.status, 0, installed.stderr);
      const before = fs.readFileSync(lock);
      const data = JSON.parse(before);
      assert.deepEqual(data.kits, [kit]);
      assert.ok(Object.keys(data.files).length);
      for (const [rel, meta] of Object.entries(data.files)) {
        if (meta.kit) assert.equal(meta.kit, kit);
        assert.ok(fs.existsSync(destination(target.rootDir, target, rel)), rel);
      }
      const inherited = run(false, [...flags, '--no-kit', 'general', '--update']);
      assert.equal(inherited.status, 0, inherited.stderr);
      assert.deepEqual(JSON.parse(inherited.stdout).inherited, [kit]);
      assert.deepEqual(JSON.parse(inherited.stdout).local, []);
      assert.deepEqual(fs.readFileSync(lock), before, 'project never writes global state');
      assert.equal(run(false, [...flags, '--no-kit', 'general', '--check']).status, 0);
      assert.equal(run(false, ['--uninstall']).status, 0);
      assert.equal(run(true, [...flags, '--check']).status, 0);
      assert.equal(run(true, ['--uninstall']).status, 0);
    }
  });
}
