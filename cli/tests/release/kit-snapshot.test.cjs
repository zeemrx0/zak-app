const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { cacheRoot } = require('../../src/zak/kit-cache');
const { localSource, localTag } = require('../../src/zak/kit-local-source');
const { hash, files } = require('../../src/zak/cli-safety');
const { writeKitFolder } = require('../kit-fixture.cjs');
const { kitSnapshot, pinnedSnapshot } = require('../../src/zak/kit-snapshot');
const SKILL = 'kits/general/agents/skills/z-general/SKILL.md';
function writer(root) {
  return (rel, text = 'x') => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
}
function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'zak-snapshot-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home'), kit = writeKitFolder(path.join(root, 'general'));
  fs.mkdirSync(home);
  return { state: { HOME: home }, root, kit, source: localSource(kit) };
}
test('read-only fresh snapshots remain transient and never create the cache', async t => {
  const f = fixture(t), handle = await kitSnapshot(f.source, { readonly: true }, f.state);
  assert.equal(fs.existsSync(handle.pkg), true);
  assert.equal(fs.existsSync(cacheRoot(f.source, f.state)), false);
  assert.match(handle.snapshot.tag, /^local-[a-f0-9]{12}$/);
  assert.equal(handle.snapshot.tag, localTag(handle.snapshot.id));
  assert.deepEqual(Object.keys(handle.snapshot.files), [SKILL]);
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
  fs.appendFileSync(path.join(handle.pkg, SKILL), 'edit');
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
test('each kit folder caches its own snapshot', async t => {
  const f = fixture(t), other = localSource(writeKitFolder(path.join(f.root, 'unity')));
  assert.notEqual(cacheRoot(other, f.state), cacheRoot(f.source, f.state));
  const first = await kitSnapshot(f.source, {}, f.state);
  fs.writeFileSync(path.join(f.kit, 'agents/skills/z-general/notes.md'), 'changed');
  const changed = await kitSnapshot(f.source, {}, f.state);
  assert.notEqual(changed.snapshot.id, first.snapshot.id);
  assert.ok(pinnedSnapshot({ source: f.source, snapshot: first.snapshot }, f.state).pkg);
});
// A pin written while a kit repository shipped its own installer: the source names a repository, and the snapshot is a
// whole packed package, cached for the installer two folders above the kit under the repository's key.
function packedPin(f) {
  const installer = path.join(f.root, 'installer'), repository = 'fixture/public-kit';
  const source = { name: 'general', repository, transport: 'local', channel: 'local', distribution: 'local',
    path: path.join(installer, 'kits/general') };
  const stage = path.join(f.root, 'stage'), write = writer(stage);
  write('package.json', JSON.stringify({ name: 'public-kit', kitControlProtocol: 2, repository: { url: `https://github.com/${repository}.git` } }));
  write('scripts/ship-kit.cjs');
  write('src/installer/cli/kit-control.js');
  write(SKILL, '---\nname: z-general\n---\n');
  const inventory = files(stage), id = hash(Buffer.from(JSON.stringify(Object.entries(inventory).sort())));
  const cache = path.join(f.state.HOME, '.local/share/zak-kit-cache', hash(Buffer.from(`${repository}:local:${installer}`)), 'local');
  assert.equal(cacheRoot(source, f.state), cache);
  fs.mkdirSync(cache, { recursive: true, mode: 0o700 });
  fs.cpSync(stage, path.join(cache, id, 'package'), { recursive: true });
  return { source, snapshot: { id, tag: localTag(id), files: inventory } };
}
test('a pin with a repository keeps resolving its packed installer under the old cache key', t => {
  const f = fixture(t), pin = packedPin(f);
  const handle = pinnedSnapshot(pin, f.state);
  assert.equal(path.basename(handle.pkg), 'package');
  assert.throws(() => pinnedSnapshot({ ...pin, source: { ...pin.source, repository: 'fixture/other-kit' } }, f.state), /unavailable|identity/);
  fs.appendFileSync(path.join(handle.pkg, SKILL), 'edit');
  assert.throws(() => pinnedSnapshot(pin, f.state), /edited/);
});
test('a snapshot holds only the regular files of the resource folders, at any depth', async t => {
  const f = fixture(t), kit = path.join(f.root, 'foo'), write = writer(kit);
  write('skills/z-foo/SKILL.md');
  write('skills/z-foo/.keep');
  write('skills/z-foo/scripts/run.cjs');
  write('nested/deeper/rules/z-foo-rule.md');
  write('README.md', '# kit');
  write('package.json', '{}');
  write('skills/z-foo/evals/run/SKILL.md');
  write('skills/z-foo/node_modules/dep/index.js');
  write('skills/z-foo/.cache/cached.md');
  write('skills/z-foo/.DS_Store');
  write('evals/run/skills/z-copy/SKILL.md');
  write('.cache/rules/z-cached.md');
  write('outside.md');
  fs.symlinkSync(path.join(kit, 'outside.md'), path.join(kit, 'skills/z-foo/linked.md'));
  const handle = await kitSnapshot(localSource(kit), { readonly: true }, f.state);
  t.after(() => handle.cleanup());
  assert.deepEqual(Object.keys(handle.snapshot.files).sort(), ['kits/foo/nested/deeper/rules/z-foo-rule.md',
    'kits/foo/skills/z-foo/.keep', 'kits/foo/skills/z-foo/SKILL.md', 'kits/foo/skills/z-foo/scripts/run.cjs']);
});
