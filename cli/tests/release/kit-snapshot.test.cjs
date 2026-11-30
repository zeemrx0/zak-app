const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { cacheRoot } = require('../../src/zak/kit-cache');
const { localSource } = require('../../src/zak/kit-local-source');
const { writeKit, writeKitFolder, kitDir } = require('../kit-fixture.cjs');
const { kitSnapshot, pinnedSnapshot } = require('../../src/zak/kit-snapshot');
function fixture(t, protocol = 2) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'zak-snapshot-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home'), kit = kitDir(path.join(root, 'kit'));
  fs.mkdirSync(home);
  writeKit(path.join(root, 'kit'), { name: 'fixture-kit', version: '8.0.0', protocol, repository: 'https://github.com/fixture/public-kit.git' });
  return { state: { HOME: home }, root, kit, source: protocol === 2 ? localSource(kit) : null };
}
test('read-only fresh snapshots remain transient and never create the cache', async t => {
  const f = fixture(t), handle = await kitSnapshot(f.source, { readonly: true }, f.state);
  assert.equal(fs.existsSync(handle.pkg), true);
  assert.equal(fs.existsSync(cacheRoot(f.source, f.state)), false);
  assert.equal(handle.snapshot.tag, 'v8.0.0');
  handle.cleanup(); assert.equal(fs.existsSync(handle.pkg), false);
});
test('mutating snapshots protect cache receipts and pinned lookup ignores cache head', async t => {
  const f = fixture(t), handle = await kitSnapshot(f.source, {}, f.state);
  const root = cacheRoot(f.source, f.state), receipt = path.join(root, 'cache.json');
  assert.equal(fs.statSync(root).mode & 0o777, 0o700);
  assert.equal(fs.statSync(receipt).mode & 0o777, 0o600);
  fs.writeFileSync(receipt, JSON.stringify({ id: 'f'.repeat(64), tag: 'v99.0.0' }));
  const exact = pinnedSnapshot({ source: f.source, snapshot: handle.snapshot }, f.state);
  assert.equal(exact.pkg, handle.pkg);
});
test('missing or edited pinned generations fail', async t => {
  const f = fixture(t), handle = await kitSnapshot(f.source, {}, f.state);
  const pin = { source: f.source, snapshot: handle.snapshot };
  fs.appendFileSync(path.join(handle.pkg, 'scripts/ship-kit.cjs'), '// edit');
  assert.throws(() => pinnedSnapshot(pin, f.state), /edited/);
  fs.rmSync(path.dirname(handle.pkg), { recursive: true, force: true });
  assert.throws(() => pinnedSnapshot(pin, f.state), /unavailable/);
});
test('a pinned generation that does not hold the pinned kit is refused', async t => {
  const f = fixture(t), handle = await kitSnapshot(f.source, {}, f.state);
  const pin = { source: { ...f.source, name: 'other-kit' }, snapshot: handle.snapshot };
  assert.throws(() => pinnedSnapshot(pin, f.state), /unavailable|identity/);
});
test('protocol-incompatible kits fail before persistent cache mutation', t => {
  const f = fixture(t, 1);
  assert.throws(() => localSource(f.kit), /control protocol 1; zak requires 2/);
  assert.equal(fs.existsSync(path.join(f.state.HOME, '.local/share/zak-kit-cache')), false);
});
test('kit sources of one installer share one cache entry, refreshed once when the installer changes', async t => {
  const f = fixture(t);
  const other = localSource(writeKitFolder(path.join(f.root, 'kit/kits/unity'), 'unity'));
  assert.equal(cacheRoot(other, f.state), cacheRoot(f.source, f.state));
  const first = await kitSnapshot(f.source, {}, f.state), second = await kitSnapshot(other, {}, f.state);
  assert.equal(second.pkg, first.pkg);
  fs.writeFileSync(path.join(f.root, 'kit/kits/unity/notes.md'), 'changed');
  const changed = await kitSnapshot(other, {}, f.state), again = await kitSnapshot(f.source, {}, f.state);
  assert.notEqual(changed.snapshot.id, first.snapshot.id);
  assert.equal(again.pkg, changed.pkg);
  const generations = fs.readdirSync(cacheRoot(f.source, f.state)).filter(name => /^[a-f0-9]{64}$/.test(name));
  assert.equal(generations.length, 2);
  assert.ok(pinnedSnapshot({ source: other, snapshot: first.snapshot }, f.state).pkg);
});
