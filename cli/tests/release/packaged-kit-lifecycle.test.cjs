const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildRelease } = require('../../scripts/build/build-release.cjs');
const { unpack } = require('../../src/release/archive-package');
const { writeKit, kitDir } = require('../kit-fixture.cjs');
const { runZak } = require('../zak-release-helper.cjs');
const ROOT = path.resolve(__dirname, '../..');
const REPOSITORY = 'fixture-owner/kit-8173';
const TOKEN = 'fixture-account-token-8173';
const NO_SOURCE = 'add a kit source: zak kit source add <path>';
// A fake kit repository with the kit folders `kits` (default: one, `name`). Its installer writes one lock for the
// --source-name zak passes.
function fakeKit(dir, name, kits = [name]) {
  writeKit(dir, { name: `${name}-repo`, kits, repository: `https://github.com/${REPOSITORY}.git` });
  fs.copyFileSync(path.join(ROOT, 'src/zak/kit-target-locator.js'), path.join(dir, 'target-locator.js'));
  fs.writeFileSync(path.join(dir, 'scripts/ship-kit.cjs'), `
const fs=require('node:fs'),a=process.argv.slice(2);
if(process.env.GH_TOKEN||process.env.GITHUB_TOKEN)process.exit(7);
const host=a[a.indexOf('--target')+1];
const project=a.find((arg,i)=>!arg.startsWith('-')&&!a[i-1]?.startsWith('--'));
const descriptor=require('../target-locator').resolveTarget({host,scope:'project',project,source:a[a.indexOf('--source-name')+1]});
process.on('message',m=>{if(m.sequence===1){
const readonly=a.includes('--check')||a.includes('--dry-run'),keep=process.env.FIXTURE_KEEP==='1',fail=process.env.FIXTURE_FAIL;
if(!readonly){if(a.includes('--uninstall')){if(!keep)fs.rmSync(descriptor.lockPath,{force:true});}
else if(fail!=='before-lock'){fs.mkdirSync(descriptor.controlRoot,{recursive:true});fs.writeFileSync(descriptor.lockPath,'owned');}}
process.send({schema:1,kind:'result',sequence:2,descriptor,exitCode:fail?1:0,complete:!keep&&!fail});
}else process.disconnect();});process.send({schema:1,kind:'prepare',sequence:1,descriptor});`);
  return kitDir(dir, name);
}
function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'zak-kit-packaged-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home'), project = path.join(root, 'project');
  for (const dir of [home, project]) fs.mkdirSync(dir);
  const build = buildRelease(ROOT, path.join(root, 'release'));
  const pkg = unpack(fs.readFileSync(path.join(build.out, build.archive)), path.join(root, 'cli'));
  const kit = fakeKit(path.join(root, 'kit'), 'alpha-kit'), second = fakeKit(path.join(root, 'second'), 'beta-kit');
  const env = { ...process.env, HOME: home, GH_TOKEN: TOKEN, GITHUB_TOKEN: TOKEN };
  for (const key of ['XDG_DATA_HOME', 'ZAK_ROOT', 'ZAK_RELEASE_API_URL', 'ZAK_RELEASE_BASE_URL',
    'CODEX_HOME', 'CLAUDE_CONFIG_DIR']) delete env[key];
  const cli = path.join(pkg, 'scripts/zak.cjs');
  function command(operation, extra = [], overrides = {}, target = project) {
    return runZak(cli, ['kit', operation, target, '--target', 'claude', '--json', ...extra], { ...env, ...overrides }, project);
  }
  const zak = (...args) => runZak(cli, ['kit', ...args], env, project);
  return { root, home, project, kit, second, pkg, env, command, zak, state: path.join(home, '.local/share/zak-kit-sources'),
    cache: path.join(home, '.local/share/zak-kit-cache') };
}
const receipts = f => fs.existsSync(f.state) ? fs.readdirSync(f.state).filter(name => /^[a-f0-9]{64}\.json$/.test(name)) : [];
function noLeaks(result) { assert.equal(result.output.includes(TOKEN), false, 'diagnostic token canary count'); }
test('packaged local lifecycle pins the local source and preserves read-only state', { timeout: 90000 }, async t => {
  const f = fixture(t);
  const missing = await f.command('install');
  assert.notEqual(missing.code, 0); assert.match(missing.output, new RegExp(NO_SOURCE));
  assert.equal(receipts(f).length, 0);
  const added = await f.zak('source', 'add', f.kit); assert.equal(added.code, 0, added.output);
  const shown = await f.zak('source', 'list', '--json'); assert.equal(shown.code, 0, shown.output);
  assert.deepEqual(JSON.parse(shown.output), { schema: 1, sources: [{ name: 'alpha-kit', path: f.kit, version: null,
    kits: [{ id: 'alpha-kit', name: 'alpha-kit' }], error: null }] });
  const install = await f.command('install'); assert.equal(install.code, 0, install.output); noLeaks(install);
  const receipt = path.join(f.state, receipts(f)[0]), before = fs.readFileSync(receipt), pin = JSON.parse(before);
  assert.equal(pin.source.distribution, 'local'); assert.equal(pin.source.path, f.kit); assert.equal(pin.state, 'installed');
  assert.equal(pin.source.name, 'alpha-kit'); assert.equal(pin.source.channel, 'local');
  assert.equal(pin.snapshot.tag, `local-${pin.snapshot.id.slice(0, 12)}`);
  assert.equal(fs.statSync(receipt).mode & 0o777, 0o600);
  const lock = path.join(f.project, '.claude/zak-lock-alpha-kit.json'), lockBefore = fs.readFileSync(lock);
  for (const [operation, extra] of [['check', []], ['install', ['--dry-run']], ['uninstall', ['--dry-run']]]) {
    const result = await f.command(operation, extra);
    assert.equal(result.code, 0, result.output); noLeaks(result);
    assert.deepEqual(fs.readFileSync(receipt), before); assert.deepEqual(fs.readFileSync(lock), lockBefore);
  }
  const partial = await f.command('uninstall', [], { FIXTURE_KEEP: '1' });
  assert.equal(partial.code, 2); noLeaks(partial); assert.equal(JSON.parse(fs.readFileSync(receipt)).state, 'cleanup-required');
  const complete = await f.command('uninstall');
  assert.equal(complete.code, 0); noLeaks(complete); assert.equal(receipts(f).length, 0);
  assert.equal(fs.existsSync(lock), false);
});
test('a failed first install leaves no record when no lock was written, and keeps a resumable one otherwise', { timeout: 120000 }, async t => {
  const f = fixture(t);
  assert.equal((await f.zak('source', 'add', f.kit)).code, 0);
  const failed = await f.command('install', [], { FIXTURE_FAIL: 'before-lock' });
  assert.notEqual(failed.code, 0); assert.equal(receipts(f).length, 0);
  const partial = await f.command('install', [], { FIXTURE_FAIL: 'after-lock' });
  assert.notEqual(partial.code, 0); assert.equal(JSON.parse(fs.readFileSync(path.join(f.state, receipts(f)[0]))).state, 'pending');
  assert.equal((await f.command('uninstall')).code, 0); assert.equal(receipts(f).length, 0);
  const again = await f.command('install', [], { FIXTURE_FAIL: 'before-lock' });
  assert.notEqual(again.code, 0);
  assert.equal((await f.zak('source', 'remove', 'alpha-kit')).code, 0);
});
test('packaged dry-run and removed flags cannot create pins or touch the target', { timeout: 90000 }, async t => {
  const f = fixture(t), target = path.join(f.root, 'preview'); fs.mkdirSync(target);
  assert.equal((await f.zak('source', 'add', f.kit)).code, 0);
  const dry = await f.command('install', ['--dry-run'], {}, target);
  assert.equal(dry.code, 0, dry.output); noLeaks(dry);
  assert.equal(receipts(f).length, 0); assert.equal(fs.existsSync(f.cache), false);
  assert.deepEqual(fs.readdirSync(target), []);
  for (const extra of [['--repo', REPOSITORY], ['--transport', 'curl'], ['--channel', 'beta'], ['--tier', 'general']]) {
    const result = await f.command('install', extra, {}, target);
    assert.notEqual(result.code, 0); assert.match(result.output, /unknown kit option/); noLeaks(result);
    assert.deepEqual(fs.readdirSync(target), []);
  }
});
test('two sources share one host with their own pins and locks, and uninstalling one keeps the other', { timeout: 120000 }, async t => {
  const f = fixture(t);
  assert.equal((await f.zak('source', 'add', f.kit)).code, 0);
  assert.equal((await f.zak('source', 'add', f.second)).code, 0);
  const ambiguous = await f.command('install');
  assert.notEqual(ambiguous.code, 0); assert.match(ambiguous.output, /--source <name> is required with 2 kit sources \(alpha-kit, beta-kit\)/);
  assert.equal(receipts(f).length, 0);
  for (const name of ['alpha-kit', 'beta-kit']) {
    const result = await f.command('install', ['--source', name]); assert.equal(result.code, 0, result.output); noLeaks(result);
  }
  assert.equal(receipts(f).length, 2);
  const locks = ['alpha-kit', 'beta-kit'].map(name => path.join(f.project, `.claude/zak-lock-${name}.json`));
  for (const lock of locks) assert.ok(fs.existsSync(lock), lock);
  const refused = await f.zak('source', 'remove', 'beta-kit');
  assert.notEqual(refused.code, 0); assert.match(refused.output, /uninstall the kits of beta-kit first/);
  assert.equal((await f.command('uninstall', ['--source', 'alpha-kit'])).code, 0);
  assert.equal(fs.existsSync(locks[0]), false); assert.ok(fs.existsSync(locks[1]));
  assert.equal(receipts(f).length, 1);
  assert.equal((await f.command('check', ['--source', 'beta-kit'])).code, 0);
  assert.equal((await f.zak('source', 'remove', 'alpha-kit')).code, 0);
  assert.equal((await f.command('uninstall', ['--source', 'beta-kit'])).code, 0);
  assert.equal(receipts(f).length, 0); assert.equal(fs.existsSync(locks[1]), false);
});
// Names in `dir`, so a test can count cache entries and generations.
const entries = dir => fs.existsSync(dir) ? fs.readdirSync(dir) : [];
test('kit sources of one installer share one cache entry that outlives uninstalling one of them', { timeout: 120000 }, async t => {
  const f = fixture(t);
  fakeKit(path.join(f.root, 'shared'), 'one-kit', ['one-kit', 'two-kit']);
  const folders = ['one-kit', 'two-kit'].map(name => kitDir(path.join(f.root, 'shared'), name));
  const added = await f.zak('source', 'add', ...folders); assert.equal(added.code, 0, added.output);
  for (const name of ['one-kit', 'two-kit']) {
    const result = await f.command('install', ['--source', name]); assert.equal(result.code, 0, result.output);
  }
  const keys = entries(f.cache);
  assert.equal(keys.length, 1, 'one cache entry per installer root');
  const channel = path.join(f.cache, keys[0], 'local');
  const generations = () => entries(channel).filter(name => /^[a-f0-9]{64}$/.test(name));
  assert.equal(generations().length, 1, 'one packed copy for both sources');
  const pins = receipts(f).map(name => JSON.parse(fs.readFileSync(path.join(f.state, name))));
  assert.deepEqual(pins.map(pin => pin.source.name).sort(), ['one-kit', 'two-kit']);
  assert.equal(new Set(pins.map(pin => pin.snapshot.id)).size, 1);
  assert.equal((await f.command('uninstall', ['--source', 'one-kit'])).code, 0);
  assert.deepEqual(entries(f.cache), keys); assert.equal(generations().length, 1);
  assert.equal((await f.command('check', ['--source', 'two-kit'])).code, 0);
  assert.equal((await f.command('uninstall', ['--source', 'two-kit'])).code, 0);
});
test('a former single-source setting or tier-based lock stops the lifecycle with an instruction', { timeout: 90000 }, async t => {
  const f = fixture(t);
  fs.mkdirSync(f.state, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(f.state, 'source-preference.json'), JSON.stringify({ schema: 1, kind: 'local', path: f.kit }), { mode: 0o600 });
  const noSource = await f.command('install');
  assert.notEqual(noSource.code, 0);
  assert.match(noSource.output, /the single kit source setting was replaced; run zak kit source add <path>/);
  assert.equal((await f.zak('source', 'add', f.kit)).code, 0);
  fs.mkdirSync(path.join(f.project, '.claude'), { recursive: true });
  const old = path.join(f.project, '.claude/zak-lock.json');
  fs.writeFileSync(old, '{}');
  for (const operation of ['install', 'check', 'uninstall']) {
    const result = await f.command(operation);
    assert.notEqual(result.code, 0, operation);
    assert.match(result.output, /tier-based zAgentKit install found at .*zak-lock\.json; uninstall it with zak 0\.5\.x/);
  }
  assert.equal(receipts(f).length, 0);
});
// Item selection and host links against the real sibling kit. Set ZAK_TARGET_KIT_SOURCE to a kit repository root
// whose package.json declares kitSelectionProtocol 2; its kits/general and kits/unity folders are the sources.
const REAL_KIT = process.env.ZAK_TARGET_KIT_SOURCE;
const realFolder = id => path.join(REAL_KIT, 'kits', id);
function realKitSupportsSelection() {
  try { return JSON.parse(fs.readFileSync(path.join(REAL_KIT, 'package.json'), 'utf8')).kitSelectionProtocol === 2; } catch { return false; }
}
test('packaged item selection, host link and follower update against the real kit', { skip: !REAL_KIT || !realKitSupportsSelection(), timeout: 300000 }, async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'zak-kit-selection-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home'), project = path.join(root, 'project');
  for (const dir of [home, project]) fs.mkdirSync(dir);
  const build = buildRelease(ROOT, path.join(root, 'release'));
  const pkg = unpack(fs.readFileSync(path.join(build.out, build.archive)), path.join(root, 'cli'));
  const cli = path.join(pkg, 'scripts/zak.cjs');
  const environment = { ...process.env, HOME: home };
  for (const key of ['XDG_DATA_HOME', 'ZAK_ROOT', 'CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'GH_TOKEN', 'GITHUB_TOKEN']) delete environment[key];
  const zak = (...args) => runZak(cli, ['kit', ...args], environment, project);
  const { resolveTarget } = require('../../src/zak/kit-target-locator');
  const lock = host => JSON.parse(fs.readFileSync(resolveTarget({ host, scope: 'project', project, env: environment, source: 'general' }).lockPath, 'utf8'));
  // Each host prints one pretty-printed JSON object; split the stream at the top-level closing braces.
  const reports = output => {
    const out = [];
    let depth = 0, start = -1, quoted = false, escaped = false;
    for (let i = 0; i < output.length; i++) {
      const c = output[i];
      if (quoted) { if (escaped) escaped = false; else if (c === '\\') escaped = true; else if (c === '"') quoted = false; continue; }
      if (c === '"') quoted = true;
      else if (c === '{') { if (depth++ === 0) start = i; }
      else if (c === '}' && --depth === 0) out.push(JSON.parse(output.slice(start, i + 1)));
    }
    return out;
  };
  assert.equal((await runZak(cli, ['kit', 'source', 'add', realFolder('general')], environment, project)).code, 0);

  const inventory = await zak('inventory', project, '--target', 'claude,codex', '--json');
  assert.equal(inventory.code, 0, inventory.output);
  const catalog = JSON.parse(inventory.output);
  assert.equal(catalog.schema, 2);
  assert.equal(catalog.sources.length, 1);
  const ids = catalog.sources[0].items.map(item => item.id);
  assert.ok(ids.length >= 2, 'inventory lists items');
  const [first, second] = ids.filter(id => /\/skills\//.test(id));

  const claude = await zak('install', project, '--target', 'claude', '--select', first, '--json');
  assert.equal(claude.code, 0, claude.output);
  const codex = await zak('install', project, '--target', 'codex', '--follow', 'claude', '--json');
  assert.equal(codex.code, 0, codex.output);
  assert.equal(lock('codex').follows, 'claude');

  const moved = await zak('update', project, '--target', 'claude', '--select', second, '--json');
  assert.equal(moved.code, 0, moved.output);
  assert.deepEqual(lock('claude').selectedResources, [second]);
  assert.deepEqual(lock('codex').selectedResources, [second]);
  assert.equal(lock('codex').follows, 'claude');
  assert.deepEqual(reports(moved.output).map(report => report.target).sort(), ['claude', 'codex']);

  const broken = await zak('update', project, '--target', 'codex', '--select', first, '--json');
  assert.equal(broken.code, 0, broken.output);
  assert.equal(lock('codex').follows, undefined);
  assert.match(broken.output, /no longer follows claude/);
});
test('real kit folders are added together, the repository root is refused, and each installs its own kit', { skip: !REAL_KIT, timeout: 300000 }, async t => {
  const f = fixture(t);
  const added = await f.zak('source', 'add', realFolder('general'), realFolder('unity'), REAL_KIT);
  assert.equal(added.code, 1, added.output);
  assert.match(added.output, /Kit source general added/); assert.match(added.output, /Kit source unity added/);
  assert.match(added.output, /is a kit repository; pick a kit folder: .*kits\/general.*kits\/unity/);
  const listed = await f.zak('source', 'list', '--json');
  assert.deepEqual(JSON.parse(listed.output).sources.map(source => [source.name, source.kits.map(kit => kit.id)]), [['general', ['general']], ['unity', ['unity']]]);
  const locks = ['general', 'unity'].map(name => path.join(f.project, `.claude/zak-lock-${name}.json`));
  for (const name of ['general', 'unity']) {
    const result = await f.zak('install', f.project, '--target', 'claude', '--source', name, '--json');
    assert.equal(result.code, 0, result.output);
  }
  for (const [index, name] of ['general', 'unity'].entries()) assert.deepEqual(JSON.parse(fs.readFileSync(locks[index], 'utf8')).kits, [name]);
  assert.equal((await f.zak('uninstall', f.project, '--target', 'claude', '--source', 'unity', '--json')).code, 0);
  assert.equal(fs.existsSync(locks[1]), false); assert.ok(fs.existsSync(locks[0]));
  assert.equal((await f.zak('source', 'remove', 'unity')).code, 0);
  assert.equal((await f.zak('uninstall', f.project, '--target', 'claude', '--source', 'general', '--json')).code, 0);
  assert.equal(receipts(f).length, 0);
});
test('a copy of the real installer packs and installs kit resources found at any depth', { skip: !REAL_KIT, timeout: 300000 }, async t => {
  const f = fixture(t), repo = path.join(f.root, 'any-depth');
  for (const rel of ['package.json', 'scripts', 'src', 'dist', 'README.md', 'LICENSE', 'kits/AGENTS.md', 'kits/README.md'])
    if (fs.existsSync(path.join(REAL_KIT, rel))) fs.cpSync(path.join(REAL_KIT, rel), path.join(repo, rel), { recursive: true });
  fs.symlinkSync(path.join(REAL_KIT, 'node_modules'), path.join(repo, 'node_modules'));
  const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(repo, 'kits', rel)), { recursive: true }); fs.writeFileSync(path.join(repo, 'kits', rel), text); };
  const skill = name => `---\nname: ${name}\ndescription: "Fixture skill ${name}."\n---\n# ${name}\n`;
  write('foo/skills/z-foo-skill/SKILL.md', skill('z-foo-skill'));
  write('foo/agents/README.md', '# Container notes\n');
  write('foo/agents/rules/z-foo-rule.md', '---\ndescription: "Fixture rule."\nalwaysApply: true\n---\n# z-foo-rule\n');
  write('foo/evals/run/installed/skills/z-copy/SKILL.md', skill('z-copy'));
  write('bar/skills/z-bar-skill/SKILL.md', skill('z-bar-skill'));
  const added = await f.zak('source', 'add', path.join(repo, 'kits/foo'), path.join(repo, 'kits/bar'));
  assert.equal(added.code, 0, added.output);
  const expected = { foo: ['.claude/rules/z-foo-rule.md', '.claude/skills/z-foo-skill/SKILL.md'], bar: ['.claude/skills/z-bar-skill/SKILL.md'] };
  for (const [name, installed] of Object.entries(expected)) {
    const result = await f.zak('install', f.project, '--target', 'claude', '--source', name, '--json');
    assert.equal(result.code, 0, result.output);
    const lock = JSON.parse(fs.readFileSync(path.join(f.project, `.claude/zak-lock-${name}.json`), 'utf8'));
    assert.deepEqual(Object.keys(lock.files).sort(), installed);
    for (const rel of installed) assert.ok(fs.existsSync(path.join(f.project, rel)), rel);
  }
});
