const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { kitInventory, assertSelectionProtocol } = require('../../src/zak/kit-inventory');
const HOME = { HOME: '/h' };
const sources = [{ name: 'alpha', kind: 'local', path: '/alpha' }, { name: 'beta', kind: 'local', path: '/beta' }];
function fixture(t, { protocol = 2, status = 0, stdout = '{"schema":2,"source":{"name":"alpha","version":"1.0.0"}}\n' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zak-inventory-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(protocol ? { kitSelectionProtocol: protocol } : {}));
  const calls = { snapshot: [], spawn: [], local: [], cleanup: 0, locks: 0 };
  const deps = {
    sources: [sources[0]],
    requireSources() { return deps.sources; },
    localSource(p) { calls.local.push(p); if (p === '/broken') throw new Error('local kit folder not found: /broken'); return { name: path.basename(p), distribution: 'local', path: p }; },
    kitSnapshot(source, options) { calls.snapshot.push(options); return { pkg: dir, snapshot: { tag: 'local-123456789abc' }, cleanup() { calls.cleanup++; } }; },
    lockSources() { calls.locks++; },
    spawnSync(exe, args, options) { calls.spawn.push({ exe, args, options }); return { status, stdout, stderr: 'kit failed\n' }; },
  };
  return { dir, calls, deps };
}
function capture(t) {
  const out = [], write = process.stdout.write;
  process.stdout.write = chunk => { out.push(String(chunk)); return true; };
  t.after(() => { process.stdout.write = write; });
  return out;
}
test('inventory runs the kit read-only for a source and wraps its output', async t => {
  const f = fixture(t), out = capture(t);
  const environment = { ...HOME, GH_TOKEN: 'x', GITHUB_TOKEN: 'y', ZAK_KIT_CONTROL: 'apply' };
  assert.equal(await kitInventory(['/project', '--target', 'claude,codex', '--json'], environment, f.deps), 0);
  assert.deepEqual(f.calls.local, ['/alpha']);
  assert.deepEqual(f.calls.snapshot, [{ readonly: true }]);
  assert.equal(f.calls.locks, 0); assert.equal(f.calls.cleanup, 1);
  const [{ args, options }] = f.calls.spawn;
  assert.deepEqual(args.slice(1), [path.resolve('/project'), '--source-name', 'alpha', '--inventory', '--target', 'claude,codex', '--json']);
  assert.match(args[0], /scripts[\\/]ship-kit\.cjs$/);
  assert.deepEqual(options.env, HOME);
  assert.deepEqual(JSON.parse(out.join('')), { schema: 2, scope: 'project',
    sources: [{ name: 'alpha', path: '/alpha', schema: 2, source: { name: 'alpha', version: '1.0.0' } }] });
});
test('inventory honors global scope and aggregates every registered source, keeping a failed one with its error', async t => {
  const f = fixture(t), out = capture(t);
  f.deps.sources = [sources[0], { name: 'broken', kind: 'local', path: '/broken' }, sources[1]];
  assert.equal(await kitInventory(['--global', '--json'], HOME, f.deps), 0);
  assert.deepEqual(f.calls.spawn[0].args.slice(1), ['--global', '--source-name', 'alpha', '--inventory', '--target', 'codex,claude', '--json']);
  const document = JSON.parse(out.join(''));
  assert.equal(document.scope, 'global');
  assert.deepEqual(document.sources.map(entry => entry.name), ['alpha', 'broken', 'beta']);
  assert.deepEqual(document.sources[1], { name: 'broken', path: '/broken', error: 'local kit folder not found: /broken' });
  assert.equal(document.sources[2].schema, 2);
});
test('--source limits the inventory to one registered source', async t => {
  const f = fixture(t), out = capture(t);
  f.deps.sources = sources;
  assert.equal(await kitInventory(['--source', 'beta', '--json'], HOME, f.deps), 0);
  assert.deepEqual(JSON.parse(out.join('')).sources.map(entry => entry.name), ['beta']);
  await assert.rejects(kitInventory(['--source', 'gamma', '--json'], HOME, f.deps), /unknown kit source: gamma/);
});
test('inventory without any registered source fails before reading a kit', async t => {
  const f = fixture(t);
  f.deps.requireSources = () => { throw new Error('add a kit source: zak kit source add <path>'); };
  await assert.rejects(kitInventory(['--json'], HOME, f.deps), { message: 'add a kit source: zak kit source add <path>' });
  assert.deepEqual(f.calls.snapshot, []);
});
test('a failing kit exit code becomes an error entry with the last stderr line', async t => {
  const f = fixture(t, { status: 3, stdout: '' }), out = capture(t);
  assert.equal(await kitInventory(['--json'], HOME, f.deps), 0);
  assert.deepEqual(JSON.parse(out.join('')).sources, [{ name: 'alpha', path: '/alpha', error: 'kit failed' }]);
  assert.equal(f.calls.cleanup, 1);
});
test('a kit without item selection keeps its entry with an error and its snapshot is cleaned up', async t => {
  for (const protocol of [0, 1]) {
    const f = fixture(t, { protocol }), out = capture(t);
    assert.equal(await kitInventory(['--json'], HOME, f.deps), 0);
    assert.match(JSON.parse(out.join('')).sources[0].error, /does not support item selection; update the kit folder/);
    assert.deepEqual(f.calls.spawn, []); assert.equal(f.calls.cleanup, 1);
  }
});
test('inventory rejects options that belong to other operations', async t => {
  const f = fixture(t);
  await assert.rejects(kitInventory(['--select', 'a/skills/z-x'], HOME, f.deps), /unknown kit inventory option/);
  await assert.rejects(kitInventory(['--kit', 'general'], HOME, f.deps), /unknown kit inventory option/);
});
test('the protocol check names the kit tag', t => {
  const f = fixture(t, { protocol: 0 });
  assert.throws(() => assertSelectionProtocol(f.dir, 'local-999999999999'), /kit source local-999999999999 does not support item selection/);
  assert.throws(() => assertSelectionProtocol(path.join(f.dir, 'missing'), 'local-999999999999'), /does not support item selection/);
});
