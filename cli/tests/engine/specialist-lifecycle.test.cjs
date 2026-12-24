const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { sandbox, ship, cleanup, SHIP } = require('./helpers/ship-sandbox.cjs');
const { projectCliEnv } = require('./helpers/project-cli-env.cjs');
const { globalTarget } = require('../../src/kit-engine/global/global-targets');
const { destination } = require('../../src/kit-engine/hosts/shared/host-install-safety');
const { nativeAgentRel, projectAgent } = require('../../src/kit-engine/shared/agent-projection');
const source = fs.readFileSync(path.join(__dirname, 'fixtures/kits/game-dev/agents/agents/z-game-designer.md'), 'utf8');
const flags = name => ['--target', name, '--kit', 'general,game-dev'];
const native = name => nativeAgentRel(name, 'agents/z-game-designer.md');
function invoke(env, args) {
  const result = spawnSync(process.execPath, [SHIP, ...args],
    { env, cwd: env.HOME, encoding: 'utf8' });
  return { code: result.status, json: result.stdout, out: `${result.stdout || ''}${result.stderr || ''}` };
}
function verifyAgent(file, name) {
  assert.equal(fs.readFileSync(file, 'utf8') === projectAgent(source, name), true, `${name}: projected specialist bytes`);
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /^(model|reasoning_effort)\s*[:=]/m);
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /^tools\s*[:=]/m);
}
for (const name of ['codex', 'claude']) {
  test(`${name} specialist opt-in, idempotency, removal and conflict preservation`, () => {
    const dir = sandbox();
    try {
      const file = path.join(dir, `.${name}`, native(name));
      let result = ship(dir, ['--target', name, '--kit', 'general']);
      assert.equal(result.code, 0, result.out);
      assert.equal(fs.existsSync(file), false);
      result = ship(dir, [...flags(name), '--update']);
      assert.equal(result.code, 0, result.out);
      verifyAgent(file, name);
      const lockPath = path.join(dir, `.${name}/zak-lock-z-agent-kit.json`);
      const before = fs.readFileSync(lockPath);
      result = ship(dir, [...flags(name), '--update']);
      assert.equal(result.code, 0, result.out);
      assert.deepEqual(fs.readFileSync(lockPath), before);
      result = ship(dir, ['--target', name, '--no-kit', 'unity,game-dev', '--update']);
      assert.equal(result.code, 0, result.out);
      assert.equal(fs.existsSync(file), false);
      result = ship(dir, [...flags(name), '--update']);
      assert.equal(result.code, 0, result.out);
      const user = fs.readFileSync(file, 'utf8') + '\nUser design constraints.\n';
      fs.writeFileSync(file, user);
      result = ship(dir, ['--target', name, '--uninstall']);
      assert.match(result.out, /conflict|protected/i);
      assert.equal(fs.readFileSync(file, 'utf8'), user);
      const retained = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
      assert.ok(Object.keys(retained.files).some(key => key.endsWith(native(name))));
    } finally { cleanup(dir); }
  });
  test(`${name} global specialist inheritance is read-only and never owned locally`, () => {
    const isolated = projectCliEnv();
    if (name === 'codex') {
      const home = path.join(isolated.home, 'quoted"-backslash\\-home');
      fs.mkdirSync(home);
      isolated.env.HOME = home;
    }
    const dir = sandbox();
    try {
      const args = ['--global', ...flags(name)];
      let result = invoke(isolated.env, args);
      assert.equal(result.code, 0, result.out);
      const target = globalTarget(name, isolated.env);
      const file = destination(target.rootDir, target, native(name));
      verifyAgent(file, name);
      const lockPath = destination(target.rootDir, target, target.lock, true);
      const before = fs.readFileSync(lockPath);
      const agentBefore = fs.readFileSync(file);
      result = invoke(isolated.env, [...args, '--update']);
      assert.equal(result.code, 0, result.out);
      assert.deepEqual(fs.readFileSync(lockPath), before);
      result = invoke(isolated.env, [dir, ...flags(name), '--json']);
      assert.equal(result.code, 0, result.out);
      const local = JSON.parse(fs.readFileSync(path.join(dir, `.${name}/zak-lock-z-agent-kit.json`), 'utf8'));
      assert.ok(JSON.parse(result.json).inherited.includes('game-dev'));
      assert.equal(Object.keys(local.files).some(key => key.endsWith(native(name))), false);
      assert.equal(fs.existsSync(path.join(dir, `.${name}`, native(name))), false);
      assert.deepEqual(fs.readFileSync(file), agentBefore);
      assert.deepEqual(fs.readFileSync(lockPath), before);
      fs.writeFileSync(file, fs.readFileSync(file, 'utf8') + '\nUser-owned edit.\n');
      result = invoke(isolated.env, [dir, ...flags(name), '--update']);
      assert.notEqual(result.code, 0, result.out);
      assert.match(result.out, /global game-dev.*edited|incompatible/);
      assert.deepEqual(fs.readFileSync(lockPath), before);
    } finally { cleanup(dir); isolated.cleanup(); }
  });
}
