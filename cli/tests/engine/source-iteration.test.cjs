const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { sandbox, snapshot } = require('./helpers/shared-skill-sandbox.cjs');

// Private regression fixture: a copy of the fixture kits, never user state.
test('explicit JSON Claude/Codex general source iteration preserves edits and HOME', t => {
  const callerEnv = { ...process.env };
  const f = sandbox(t);
  const source = path.join(f.base, 'source');
  fs.cpSync(path.join(__dirname, 'fixtures/kits'), source, { recursive: true });
  assert.equal(fs.realpathSync(f.home), f.home);
  assert.notEqual(f.home, callerEnv.HOME);
  assert.equal(f.env.HOME, f.home);
  assert.equal(f.env.USERPROFILE, f.home);
  for (const key of ['CODEX_HOME', 'CLAUDE_CONFIG_DIR']) {
    assert.ok(!(key in f.env), `${key} is not inherited`);
  }
  const homeBefore = snapshot(f.home);
  function run(flags = [], expected = 0) {
    const results = ['claude', 'codex'].map(target => {
      const result = spawnSync(process.execPath, [path.join(__dirname, 'helpers/ship-kit.cjs'), '--kits-root', source,
        f.project, '--target', target, '--kit', 'general', '--json', ...flags],
      { cwd: f.project, env: f.env, encoding: 'utf8', timeout: 30000 });
      assert.equal(result.error, undefined);
      assert.equal(result.signal, null);
      assert.equal(result.status, expected, result.stderr || result.stdout);
      return { target, exitCode: result.status, reports: [JSON.parse(result.stdout)] };
    });
    assert.deepEqual(snapshot(f.home), homeBefore, 'project commands never create a user install');
    return results;
  }
  function resolvingLocks() {
    for (const name of ['claude', 'codex']) {
      const lock = JSON.parse(fs.readFileSync(path.join(f.project, `.${name}/zak-lock-z-agent-kit.json`), 'utf8'));
      assert.deepEqual(lock.kits, ['general']);
      assert.ok(Object.keys(lock.files).length > 0, `${name} owns files`);
      const root = f.project;
      for (const rel of [...Object.keys(lock.files), ...(lock.hooks ? [lock.hooks.path] : [])]) {
        const file = path.resolve(root, rel);
        assert.ok(file.startsWith(root + path.sep), `${name}: bounded ${rel}`);
        assert.ok(fs.lstatSync(file).isFile(), `${name}: regular file ${rel}`);
        assert.equal(fs.realpathSync(file), file, `${name}: canonical ${rel}`);
      }
    }
  }
  const installed = run();
  assert.ok(installed.every(({ exitCode }) => exitCode === 0));
  resolvingLocks();
  const first = snapshot(f.project);
  for (const flags of [[], ['--update']]) {
    assert.ok(run(flags).every(({ exitCode, reports }) =>
      exitCode === 0 && reports.every(report => report.wroteLock === false)));
    assert.deepEqual(snapshot(f.project), first, 'repeat leaves payload and lock bytes unchanged');
    resolvingLocks();
  }

  const skill = 'skills/z-codebase-memory/SKILL.md';
  const edited = { claude: `.claude/${skill}`, codex: `.agents/${skill}` };
  const userBytes = {};
  for (const [name, rel] of Object.entries(edited)) {
    const file = path.join(f.project, rel);
    fs.appendFileSync(file, '\nUser-owned edit.\n');
    userBytes[name] = fs.readFileSync(file);
  }
  fs.appendFileSync(path.join(source, 'general/agents', skill), '\nChanged upstream source.\n');
  const codexBefore = ['.agents', '.codex'].map(rel => snapshot(path.join(f.project, rel)));
  const updated = run(['--update'], 1);
  assert.deepEqual(updated.map(({ exitCode }) => exitCode), [1, 1]);
  assert.ok(updated[0].reports.some(report => report.wroteLock === false &&
    report.conflicts.some(({ rel }) => rel === edited.claude)));
  assert.ok(updated[1].reports.some(report => report.wroteLock === false &&
    report.conflicts.some(({ rel }) => rel === edited.codex)));
  for (const [name, rel] of Object.entries(edited)) {
    assert.deepEqual(fs.readFileSync(path.join(f.project, rel)), userBytes[name]);
  }
  assert.deepEqual(['.agents', '.codex'].map(rel => snapshot(path.join(f.project, rel))), codexBefore);
  assert.equal(fs.existsSync(path.join(f.project, 'AGENTS.md')), false, 'install never creates AGENTS.md');
  resolvingLocks();
  assert.ok(Object.keys(process.env).length === Object.keys(callerEnv).length &&
    Object.keys(callerEnv).every(key => process.env[key] === callerEnv[key]),
  'caller environment stays unchanged; real HOME is never passed to the installer');
});
