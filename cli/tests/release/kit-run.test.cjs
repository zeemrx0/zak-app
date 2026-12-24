const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runKitHost } = require('../../src/kit-engine/run');
const { resolveTarget } = require('../../src/kit-engine/shared/target-contract');

const kitsRoot = path.resolve(__dirname, '../engine/fixtures/kits');

function sandbox(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'zak-kit-run-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home'), project = path.join(root, 'project');
  fs.mkdirSync(home); fs.mkdirSync(project);
  return { home, project, env: { HOME: home } };
}
// Runs one host without letting its report reach the test output.
async function quietly(t, options) {
  const log = t.mock.method(console, 'log', () => {}), error = t.mock.method(console, 'error', () => {});
  try { return await runKitHost(options); }
  finally { log.mock.restore(); error.mock.restore(); }
}

for (const host of ['codex', 'claude']) for (const scope of ['project', 'global'])
test(`a run prepares before it mutates and reports completion for ${host} ${scope}`, async t => {
  const { project, env } = sandbox(t);
  const descriptor = resolveTarget({ host, scope, project, env, source: 'general' });
  const where = scope === 'global' ? ['--global'] : [project];
  const events = [];
  const run = (extra, onResult) => quietly(t, { kitsRoot, source: 'general', args: [...where, '--target', host, '--json', ...extra],
    env, descriptor,
    onPrepare(value) { assert.deepEqual(value, descriptor); events.push(fs.existsSync(descriptor.lockPath) ? 'locked' : 'unlocked'); },
    onResult });

  const install = await run([], result => { events.push('result'); assert.equal(result.complete, true); });
  assert.equal(install.code, 0);
  assert.deepEqual(events, ['unlocked', 'result']);

  const lock = fs.readFileSync(descriptor.lockPath);
  assert.equal((await run(['--check'])).code, 0);
  assert.deepEqual(fs.readFileSync(descriptor.lockPath), lock);

  const rel = Object.keys(JSON.parse(lock).files).find(key => key.endsWith('z-codebase-memory/SKILL.md'));
  const file = scope === 'global' ? path.join(descriptor.skillsRoot, 'z-codebase-memory', 'SKILL.md') : path.join(project, rel);
  const original = fs.readFileSync(file);
  fs.appendFileSync(file, '\nuser edit\n');
  const partial = await run(['--uninstall']);
  assert.equal(partial.code, 2);
  assert.equal(partial.result.complete, false);
  assert.equal(fs.existsSync(file), true);

  fs.writeFileSync(file, original);
  const removed = await run(['--uninstall']);
  assert.equal(removed.code, 0);
  assert.equal(removed.result.complete, true);
  assert.equal(fs.existsSync(descriptor.lockPath), false);
});

test('a descriptor for another target stops the run before any preparation or write', async t => {
  const { project, env } = sandbox(t);
  const descriptor = resolveTarget({ host: 'codex', scope: 'project', project, env, source: 'general' });
  await assert.rejects(quietly(t, { kitsRoot, source: 'general', args: [project, '--target', 'claude', '--json'], env, descriptor,
    onPrepare() { assert.fail('prepared'); } }), /installer target mismatch/);
  assert.deepEqual(fs.readdirSync(project), []);
});

test('a throw from the preparation leaves the target untouched', async t => {
  const { project, env } = sandbox(t);
  await assert.rejects(quietly(t, { kitsRoot, source: 'general', args: [project, '--target', 'claude', '--json'], env,
    onPrepare() { throw new Error('pin not written'); } }), /pin not written/);
  assert.deepEqual(fs.readdirSync(project), []);
});

test('a failed host leaves no run state behind for the next one', async t => {
  const { home, project, env } = sandbox(t);
  const previous = process.exitCode;
  const results = [];
  const failed = await quietly(t, { kitsRoot, source: 'general', args: [project, '--target', 'claude', '--kit', 'unity', '--json'], env,
    onResult: result => results.push(result.complete) });
  assert.equal(failed.code, 1);
  await assert.rejects(quietly(t, { kitsRoot, source: 'general', args: [project, '--target', 'claude', '--json'], env,
    onResult() { throw new Error('pin not finished'); } }), /pin not finished/);
  assert.equal(process.exitCode, previous);

  // Another source on the next host is scoped to its own kit and lock, and finds nothing of the failed runs.
  const next = await quietly(t, { kitsRoot, source: 'unity', args: ['--global', '--target', 'codex', '--json'], env,
    onResult: result => results.push(result.complete) });
  assert.equal(next.code, 0);
  assert.deepEqual(results, [false, true]);
  const lock = JSON.parse(fs.readFileSync(path.join(home, '.codex/zak-lock-unity.json'), 'utf8'));
  assert.deepEqual(lock.kits, ['unity']);
  assert.equal(process.exitCode, previous);
});
