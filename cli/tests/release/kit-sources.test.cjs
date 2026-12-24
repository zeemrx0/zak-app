const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { kitSourceCommand } = require('../../src/zak/kit-source-command');
const { readSources, requireSources, addSource, registeredSource } = require('../../src/zak/kit-sources');
const { localSource, readKit, defaultLocalPath, declaresKit, detectKit, resourceFolders, localTag } = require('../../src/zak/kit-local-source');
const { stateRoot, pinKey, writePin } = require('../../src/zak/kit-source-pins');
const { resolveTarget } = require('../../src/kit-engine/shared/target-contract');
const { writeKit, writeKitFolder, kitDir } = require('../kit-fixture.cjs');
// Two kit repositories: `repo` holds the general and extra kits, `other` holds its own general kit.
function home(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'zak-source-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repo = writeKit(path.join(root, 'repo'), { kits: ['general', 'extra'] });
  const other = writeKit(path.join(root, 'other'));
  return { root, repo, other, general: kitDir(repo, 'general'), extra: kitDir(repo, 'extra'), vars: { HOME: root } };
}
function capture(t) {
  const lines = [], errors = [], log = console.log, error = console.error;
  console.log = message => lines.push(String(message));
  console.error = message => errors.push(String(message));
  t.after(() => { console.log = log; console.error = error; });
  return Object.assign(lines, { errors });
}
const quiet = { tty: false };
const descriptorOf = (h, name) => resolveTarget({ host: 'claude', scope: 'project', project: h.root, env: h.vars, source: name });
// A pin that records an installed source, enough for the removal guard.
function pin(h, source, state) {
  writePin({ schema: 1, descriptor: descriptorOf(h, source.name), source, state, operation: 'install',
    snapshot: { id: 'a'.repeat(64), tag: localTag('a'.repeat(64)),
      files: { [`kits/${source.name}/skills/z-${source.name}/SKILL.md`]: 'b'.repeat(64) } } }, h.vars);
}
test('source add stores a relative or absolute kit folder under its folder name', async t => {
  const h = home(t); capture(t);
  assert.equal(await kitSourceCommand(['add', 'repo/kits/general'], h.vars, { ...quiet, cwd: h.root }), 0);
  assert.deepEqual(readSources(h.vars), [{ name: 'general', kind: 'local', path: h.general }]);
  assert.equal(await kitSourceCommand(['add', h.extra], h.vars, { ...quiet, cwd: '/' }), 0);
  assert.deepEqual(readSources(h.vars).map(source => source.name), ['general', 'extra']);
  assert.equal(fs.statSync(path.join(stateRoot(h.vars), 'sources.json')).mode & 0o777, 0o600);
});
test('a repository root is not a source, and the refusal names its kit folders', async t => {
  const h = home(t); capture(t);
  for (const skipped of ['.hidden', 'node_modules', 'evals']) writeKitFolder(path.join(h.repo, 'kits', skipped), ['rules']);
  await assert.rejects(kitSourceCommand(['add', h.repo], h.vars, { ...quiet, cwd: h.root }),
    { message: `not a kit source: ${h.repo} is a kit repository; pick a kit folder: kits/extra, kits/general` });
  await assert.rejects(kitSourceCommand(['add', h.root], h.vars, { ...quiet, cwd: h.root }), /has two skills folders/);
  assert.deepEqual(readSources(h.vars), []);
});
test('a kit folder is a source wherever it sits, without an installer', async t => {
  const h = home(t); capture(t);
  const loose = writeKitFolder(path.join(h.root, 'loose'));
  const nested = writeKitFolder(path.join(h.repo, 'kits/group/inner'));
  assert.equal(await kitSourceCommand(['add', loose, nested], h.vars, { ...quiet, cwd: h.root }), 0);
  assert.deepEqual(readSources(h.vars).map(source => [source.name, source.path]), [['loose', loose], ['inner', nested]]);
});
test('a kit folder that is too large to search is refused', async t => {
  const h = home(t); capture(t);
  const kit = writeKitFolder(path.join(h.root, 'huge'));
  const bulk = path.join(kit, 'bulk');
  fs.mkdirSync(bulk);
  for (let index = 0; index < 20000; index++) fs.writeFileSync(path.join(bulk, `f${index}`), '');
  await assert.rejects(kitSourceCommand(['add', kit], h.vars, { ...quiet, cwd: h.root }),
    { message: `kit folder ${kit} is too large to search: more than 20000 entries` });
  assert.deepEqual(readSources(h.vars), []);
});
test('source add refuses a bad folder and a duplicate name or path', async t => {
  const h = home(t); capture(t);
  const deps = { ...quiet, cwd: h.root };
  await assert.rejects(kitSourceCommand(['add', 'missing'], h.vars, deps), /not found/);
  const empty = path.join(h.repo, 'kits/empty');
  fs.mkdirSync(path.join(empty, 'agents/skills'), { recursive: true });
  await assert.rejects(kitSourceCommand(['add', empty], h.vars, deps),
    { message: `not a kit source: ${empty} has no skills, rules or agents folder` });
  const badName = writeKitFolder(path.join(h.repo, 'kits/Bad_Id'));
  await assert.rejects(kitSourceCommand(['add', badName], h.vars, deps), /kit folder name Bad_Id must match/);
  assert.equal(await kitSourceCommand(['add', h.general], h.vars, deps), 0);
  await assert.rejects(kitSourceCommand(['add', h.general], h.vars, deps), /kit folder already registered as general/);
  await assert.rejects(kitSourceCommand(['add', kitDir(h.other, 'general')], h.vars, deps),
    { message: `a kit source named general is already registered from ${h.general}; remove it first to add ${kitDir(h.other, 'general')}` });
  assert.equal(readSources(h.vars).length, 1);
  for (const args of [['add', '--json'], ['add', 'a', '-x'], ['remove'], ['remove', 'a', 'b'], ['bogus'], ['list', 'x'], ['add']])
    await assert.rejects(kitSourceCommand(args, h.vars, deps), /usage: zak kit source/);
});
test('a kit is found by its resource folders, searched recursively by content', t => {
  const h = home(t), kit = path.join(h.root, 'detect');
  const write = (rel, text = 'x') => { fs.mkdirSync(path.dirname(path.join(kit, rel)), { recursive: true }); fs.writeFileSync(path.join(kit, rel), text); };
  fs.mkdirSync(kit);
  assert.equal(detectKit(kit), null, 'an empty folder is not a kit');
  write('agents/notes.txt');
  write('agents/skills/z-draft/notes.md');
  write('.hidden/rules/z-hidden.md');
  write('node_modules/pkg/rules/z-dep.md');
  write('evals/run/installed/skills/z-copy/SKILL.md');
  assert.deepEqual(resourceFolders(kit), {}, 'skills without SKILL.md, dot-folders, node_modules and evals do not count');
  assert.equal(detectKit(kit), null);
  // agents/ holds no agent file, so it is walked into and agents/agents is the agent folder.
  write('agents/agents/z-helper.md', '---\nname: z-helper\n---\n');
  write('agents/rules/z-rule.md');
  write('agents/skills/z-real/SKILL.md');
  write('agents/skills/z-real/agents/z-inner.md');
  assert.deepEqual(resourceFolders(kit), { agents: path.join(kit, 'agents/agents'), rules: path.join(kit, 'agents/rules'),
    skills: path.join(kit, 'agents/skills') });
  assert.deepEqual(detectKit(kit), { id: 'detect', name: 'detect' });
  write('extra/rules/z-other.md');
  assert.throws(() => detectKit(kit),
    { message: `kit folder ${kit} has two rules folders: ${path.join(kit, 'agents/rules')} and ${path.join(kit, 'extra/rules')}` });
});
test('an agents folder needs an agent file, so a README.md in the container does not hide the folders below it', t => {
  const h = home(t), kit = path.join(h.root, 'readme');
  const write = (rel, text = 'x') => { fs.mkdirSync(path.dirname(path.join(kit, rel)), { recursive: true }); fs.writeFileSync(path.join(kit, rel), text); };
  write('agents/README.md', '# Kit notes\n');
  write('agents/rules/z-rule.md');
  write('agents/skills/z-skill/SKILL.md');
  write('agents/agents/z-agent.md', '---\nname: z-agent\ndescription: "An agent."\n---\n');
  assert.deepEqual(resourceFolders(kit), { agents: path.join(kit, 'agents/agents'), rules: path.join(kit, 'agents/rules'),
    skills: path.join(kit, 'agents/skills') });
  const plain = path.join(h.root, 'plain');
  for (const [rel, text] of [['agents/no-name.md', '---\ndescription: x\n---\n'], ['agents/body.md', '# x\nname: body\n']]) {
    fs.mkdirSync(path.join(plain, 'agents'), { recursive: true }); fs.writeFileSync(path.join(plain, rel), text);
  }
  assert.equal(detectKit(plain), null, 'a name outside a leading --- block is not agent frontmatter');
});
test('detection needs SKILL.md to be a file and refuses an unreadable folder by name', { skip: process.getuid?.() === 0 }, t => {
  const h = home(t), kit = path.join(h.root, 'edge');
  fs.mkdirSync(path.join(kit, 'skills/z-dir/SKILL.md'), { recursive: true });
  assert.equal(detectKit(kit), null, 'a SKILL.md folder is not a skill');
  fs.mkdirSync(path.join(kit, 'rules'));
  fs.writeFileSync(path.join(kit, 'rules/z-rule.md'), '#');
  const locked = path.join(kit, 'locked');
  fs.mkdirSync(locked);
  fs.chmodSync(locked, 0o000);
  try { assert.throws(() => detectKit(kit), error => error.message.startsWith(`cannot read kit folder ${locked} (`)); }
  finally { fs.chmodSync(locked, 0o700); }
});
test('a snapshot declares the kit of each kit folder with resources', t => {
  const h = home(t);
  assert.equal(declaresKit(h.repo, 'general'), true);
  assert.equal(declaresKit(h.repo, 'missing'), false);
  assert.equal(declaresKit(h.repo, 'Bad'), false);
  fs.mkdirSync(path.join(h.repo, 'kits/bare'));
  assert.equal(declaresKit(h.repo, 'bare'), false);
});
test('several paths are added one by one; failures are reported per path and exit 1', async t => {
  const h = home(t), out = capture(t);
  const code = await kitSourceCommand(['add', h.general, h.repo, h.extra, 'missing'], h.vars, { ...quiet, cwd: h.root });
  assert.equal(code, 1);
  assert.deepEqual(readSources(h.vars).map(source => source.name), ['general', 'extra']);
  assert.deepEqual(out.splice(0), [`Kit source general added: ${h.general}`, `Kit source extra added: ${h.extra}`]);
  assert.deepEqual(out.errors, [
    `${h.repo}: not a kit source: ${h.repo} is a kit repository; pick a kit folder: kits/extra, kits/general`,
    `missing: local kit folder not found: ${path.join(h.root, 'missing')}`,
    '2 of 4 kit folders were not added']);
  out.errors.length = 0;
  assert.equal(await kitSourceCommand(['add', kitDir(h.other, 'general'), h.general], h.vars, { ...quiet, cwd: h.root }), 1);
  assert.equal(out.errors.length, 3);
  assert.equal(await kitSourceCommand(['add', h.repo], h.vars, { ...quiet, cwd: h.root }).catch(error => error.message),
    `not a kit source: ${h.repo} is a kit repository; pick a kit folder: kits/extra, kits/general`);
});
test('source list prints text and the JSON shape with one kit per source, and keeps a broken folder with its error', async t => {
  const h = home(t), lines = capture(t);
  assert.equal(await kitSourceCommand([], h.vars, quiet), 0);
  assert.deepEqual(lines.splice(0), ['Kit sources: not set; add one with zak kit source add <path>']);
  addSource(h.general, h.vars);
  assert.equal(await kitSourceCommand(['list'], h.vars, quiet), 0);
  assert.deepEqual(lines.splice(0), [`general  ${h.general}  general`]);
  addSource(h.extra, h.vars);
  fs.rmSync(h.extra, { recursive: true });
  assert.equal(await kitSourceCommand(['list', '--json'], h.vars, quiet), 0);
  assert.deepEqual(JSON.parse(lines.pop()), { schema: 1, sources: [
    { name: 'general', path: h.general, version: null, error: null, kits: [{ id: 'general', name: 'general' }] },
    { name: 'extra', path: h.extra, version: null, kits: [], error: `local kit folder not found: ${h.extra}` }] });
});
test('a registered folder that now resolves to another kit is reported and refused', async t => {
  const h = home(t), lines = capture(t);
  const entry = addSource(h.extra, h.vars);
  fs.renameSync(h.extra, kitDir(h.repo, 'renamed'));
  fs.symlinkSync(kitDir(h.repo, 'renamed'), h.extra);
  assert.throws(() => registeredSource(entry, localSource), /is now kit renamed, not extra; remove and add the kit source again/);
  assert.equal(await kitSourceCommand(['list', '--json'], h.vars, quiet), 0);
  assert.match(JSON.parse(lines.pop()).sources[0].error, /is now kit renamed/);
});
test('source remove deletes an entry unless kits of that source are installed', async t => {
  const h = home(t); capture(t);
  const source = addSource(h.general, h.vars); addSource(h.extra, h.vars);
  pin(h, localSource(h.general), 'installed');
  await assert.rejects(kitSourceCommand(['remove', 'general'], h.vars, quiet), /uninstall the kits of general first/);
  assert.equal(await kitSourceCommand(['remove', 'extra'], h.vars, quiet), 0);
  assert.deepEqual(readSources(h.vars), [source]);
  await assert.rejects(kitSourceCommand(['remove', 'extra'], h.vars, quiet), /unknown kit source: extra/);
  fs.unlinkSync(path.join(stateRoot(h.vars), pinKey(descriptorOf(h, 'general')) + '.json'));
  assert.equal(await kitSourceCommand(['remove', 'general'], h.vars, quiet), 0);
  assert.deepEqual(readSources(h.vars), []);
});
test('interactive source add prompts for one path and honors cancel', async t => {
  const h = home(t); capture(t);
  let initial;
  const prompt = { async promptKitPath({ initialValue, validate }) {
    initial = initialValue;
    assert.match(validate(h.repo), /pick a kit folder/); assert.equal(validate(h.general), undefined); return h.general; } };
  assert.equal(await kitSourceCommand(['add'], h.vars, { tty: true, cwd: h.root, prompt: () => prompt, defaultLocalPath: () => '/default' }), 0);
  assert.equal(initial, '/default');
  assert.equal(readSources(h.vars)[0].path, h.general);
  assert.equal(await kitSourceCommand(['add'], h.vars, { tty: true, cwd: h.root, prompt: () => ({ async promptKitPath() { return null; } }) }), 130);
  assert.equal(readSources(h.vars).length, 1);
});
test('the suggested path is the current kit folder or the first kit folder of a repository here', t => {
  const h = home(t);
  assert.equal(defaultLocalPath(h.general), h.general);
  assert.equal(defaultLocalPath(h.repo), h.extra);
  assert.equal(defaultLocalPath(h.root), '');
});
test('local sources take their name from the kit folder and use the local channel without a version', t => {
  const h = home(t);
  assert.deepEqual(localSource(h.general), { name: 'general', transport: 'local', channel: 'local', distribution: 'local', path: h.general });
  assert.equal(localSource(writeKitFolder(kitDir(h.repo, 'rules-only'), ['rules'])).name, 'rules-only');
});
test('an empty registry explains the replaced single-source setting when its file remains', t => {
  const h = home(t);
  assert.throws(() => requireSources(h.vars), { message: 'add a kit source: zak kit source add <path>' });
  fs.mkdirSync(stateRoot(h.vars, true), { recursive: true });
  fs.writeFileSync(path.join(stateRoot(h.vars), 'source-preference.json'), JSON.stringify({ schema: 1, kind: 'local', path: h.repo }), { mode: 0o600 });
  assert.throws(() => requireSources(h.vars), { message: 'the single kit source setting was replaced; run zak kit source add <path>' });
  addSource(h.general, h.vars);
  assert.equal(requireSources(h.vars).length, 1);
});
test('a malformed registry fails closed', t => {
  const h = home(t);
  fs.mkdirSync(stateRoot(h.vars, true), { recursive: true });
  const file = path.join(stateRoot(h.vars), 'sources.json');
  for (const value of [{ schema: 2, sources: [] }, { schema: 1, sources: [{ name: 'Bad', kind: 'local', path: '/x' }] },
    { schema: 1, sources: [{ name: 'a-kit', kind: 'local', path: 'relative' }] },
    { schema: 1, sources: [{ name: 'a-kit', kind: 'local', path: '/x' }, { name: 'a-kit', kind: 'local', path: '/y' }] }]) {
    fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
    assert.throws(() => readSources(h.vars), /invalid kit source registry/);
  }
});

test('relocate preserves order and validates the replacement', async t => {
  const h = home(t), out = capture(t), deps = { ...quiet, cwd: h.root };
  addSource(h.general, h.vars); addSource(h.extra, h.vars);
  const next = kitDir(h.other, 'general');
  pin(h, localSource(h.general), 'installed');
  assert.equal(await kitSourceCommand(['relocate', 'general', next], h.vars, deps), 0);
  assert.deepEqual(readSources(h.vars).map(s => [s.name, s.path]), [['general', next], ['extra', h.extra]]);
  assert.equal(out.pop(), `Kit source general now uses ${next}`);
  assert.equal(await kitSourceCommand(['relocate', 'general', next], h.vars, deps), 0);
  await assert.rejects(kitSourceCommand(['relocate', 'unknown', next], h.vars, deps), /unknown kit source: unknown/);
  await assert.rejects(kitSourceCommand(['relocate', 'general', h.extra], h.vars, deps), /already registered as extra/);
  await assert.rejects(kitSourceCommand(['relocate', 'extra', next], h.vars, deps), /already registered as general/);
  await assert.rejects(kitSourceCommand(['relocate', 'general', 'missing'], h.vars, deps), /not found/);
  await assert.rejects(kitSourceCommand(['relocate', 'general'], h.vars, deps), /usage:/);
  const mismatch = writeKitFolder(path.join(h.other, 'kits/new'));
  await assert.rejects(kitSourceCommand(['relocate', 'general', mismatch], h.vars, deps), /is kit new, not general/);
});
