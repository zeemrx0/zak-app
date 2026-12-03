const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { cacheRoot } = require('../../src/zak/kit-cache');
const { localSource, localTag } = require('../../src/zak/kit-local-source');
const { writeKit, writeKitFolder, kitDir } = require('../kit-fixture.cjs');
const { kitSnapshot, pinnedSnapshot } = require('../../src/zak/kit-snapshot');
function fixture(t, protocol = 2) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'zak-snapshot-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home'), kit = kitDir(path.join(root, 'kit'));
  fs.mkdirSync(home);
  writeKit(path.join(root, 'kit'), { name: 'fixture-kit', protocol, repository: 'https://github.com/fixture/public-kit.git' });
  return { state: { HOME: home }, root, kit, source: protocol === 2 ? localSource(kit) : null };
}
test('read-only fresh snapshots remain transient and never create the cache', async t => {
  const f = fixture(t), handle = await kitSnapshot(f.source, { readonly: true }, f.state);
  assert.equal(fs.existsSync(handle.pkg), true);
  assert.equal(fs.existsSync(cacheRoot(f.source, f.state)), false);
  assert.match(handle.snapshot.tag, /^local-[a-f0-9]{12}$/);
  assert.equal(handle.snapshot.tag, localTag(handle.snapshot.id));
  assert.equal(JSON.parse(fs.readFileSync(path.join(handle.pkg, 'package.json'))).version, undefined, 'the packed package keeps its versionless package.json');
  handle.cleanup(); assert.equal(fs.existsSync(handle.pkg), false);
  const again = await kitSnapshot(f.source, { readonly: true }, f.state);
  assert.deepEqual(again.snapshot, handle.snapshot, 'the same content packs to the same id and tag');
  again.cleanup();
});
test('mutating snapshots protect cache receipts and pinned lookup ignores cache head', async t => {
  const f = fixture(t), handle = await kitSnapshot(f.source, {}, f.state);
  const root = cacheRoot(f.source, f.state), receipt = path.join(root, 'cache.json');
  assert.equal(fs.statSync(root).mode & 0o777, 0o700);
  assert.equal(fs.statSync(receipt).mode & 0o777, 0o600);
  fs.writeFileSync(receipt, JSON.stringify({ id: 'f'.repeat(64), tag: localTag('f'.repeat(64)) }));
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
test('a pinned generation that does not hold the pinned kit or tag is refused', async t => {
  const f = fixture(t), handle = await kitSnapshot(f.source, {}, f.state);
  const pin = { source: { ...f.source, name: 'other-kit' }, snapshot: handle.snapshot };
  assert.throws(() => pinnedSnapshot(pin, f.state), /unavailable|identity/);
  const retagged = { source: f.source, snapshot: { ...handle.snapshot, tag: localTag('0'.repeat(64)) } };
  assert.throws(() => pinnedSnapshot(retagged, f.state), /identity mismatch/);
});
test('protocol-incompatible kits fail before persistent cache mutation', t => {
  const f = fixture(t, 1);
  assert.throws(() => localSource(f.kit), /control protocol 1; zak requires 2/);
  assert.equal(fs.existsSync(path.join(f.state.HOME, '.local/share/zak-kit-cache')), false);
});
test('kit sources of one installer share one cache entry, refreshed once when the installer changes', async t => {
  const f = fixture(t);
  const other = localSource(writeKitFolder(path.join(f.root, 'kit/kits/unity')));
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
test('a versionless kit with a files list packs exactly what npm includes', async t => {
  const f = fixture(t), kitRoot = path.join(f.root, 'kit');
  const metadata = JSON.parse(fs.readFileSync(path.join(kitRoot, 'package.json')));
  fs.writeFileSync(path.join(kitRoot, 'package.json'), JSON.stringify({ ...metadata, files: ['kits/*/agents/**', 'scripts/', 'src/installer/'] }));
  const write = (rel, text = 'x') => { fs.mkdirSync(path.dirname(path.join(kitRoot, rel)), { recursive: true }); fs.writeFileSync(path.join(kitRoot, rel), text); };
  write('kits/general/evals/run/skills/z-copy/SKILL.md');
  write('node_modules/dep/index.js');
  write('docs/notes.md');
  write('README.md', '# kit');
  const handle = await kitSnapshot(f.source, { readonly: true }, f.state);
  t.after(() => handle.cleanup());
  assert.deepEqual(Object.keys(handle.snapshot.files).sort(), ['README.md', 'kits/general/agents/skills/z-general/SKILL.md',
    'package.json', 'scripts/ship-kit.cjs', 'src/installer/cli/kit-control.js']);
  assert.deepEqual(fs.readFileSync(path.join(handle.pkg, 'package.json')), fs.readFileSync(path.join(kitRoot, 'package.json')));
});
test('a kit packs every resource folder that detection finds, at any depth, and skips what detection skips', async t => {
  const f = fixture(t), kitRoot = path.join(f.root, 'kit');
  const metadata = JSON.parse(fs.readFileSync(path.join(kitRoot, 'package.json')));
  fs.writeFileSync(path.join(kitRoot, 'package.json'), JSON.stringify({ ...metadata, files: ['kits/*/**', '!kits/**/evals/**',
    '!kits/**/node_modules/**', '!kits/**/.*/**', 'scripts/', 'src/installer/'] }));
  const write = (rel, text = 'x') => { fs.mkdirSync(path.dirname(path.join(kitRoot, rel)), { recursive: true }); fs.writeFileSync(path.join(kitRoot, rel), text); };
  write('kits/foo/skills/z-foo/SKILL.md');
  write('kits/foo/skills/z-foo/.keep');
  write('kits/foo/agents/README.md', '# notes');
  write('kits/foo/agents/rules/z-foo-rule.md');
  write('kits/foo/evals/run/skills/z-copy/SKILL.md');
  write('kits/foo/.cache/rules/z-cached.md');
  write('kits/foo/node_modules/dep/index.js');
  write('kits/bar/skills/z-bar/SKILL.md');
  const packed = {};
  for (const name of ['foo', 'bar']) {
    const handle = await kitSnapshot(localSource(path.join(kitRoot, 'kits', name)), { readonly: true }, f.state);
    t.after(() => handle.cleanup());
    packed[name] = Object.keys(handle.snapshot.files).filter(rel => /^kits\/(foo|bar)\//.test(rel)).sort();
  }
  assert.deepEqual(packed.foo, ['kits/bar/skills/z-bar/SKILL.md', 'kits/foo/agents/README.md', 'kits/foo/agents/rules/z-foo-rule.md',
    'kits/foo/skills/z-foo/.keep', 'kits/foo/skills/z-foo/SKILL.md']);
  assert.deepEqual(packed.bar, packed.foo, 'both kit folders share one packed installer');
});
