const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { fixture } = require('./helpers/resource-picker-sandbox.cjs');
const skill = 'general/skills/z-ste';
const other = 'general/skills/z-codebase-memory';
const inventory = (f, extra = ['--target', 'claude,codex']) => {
  const result = f.invoke(['--inventory', '--json', ...extra]);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  return JSON.parse(result.stdout);
};
function snapshot(root) {
  const out = {};
  if (!fs.existsSync(root)) return out;
  for (const rel of fs.readdirSync(root, { recursive: true })) {
    const stat = fs.lstatSync(path.join(root, rel));
    if (stat.isFile()) out[rel] = [stat.mtimeMs, fs.readFileSync(path.join(root, rel)).toString('base64')];
  }
  return out;
}
test('an empty location lists items and no installed host', t => {
  const f = fixture(t);
  const before = snapshot(f.base);
  const data = inventory(f);
  assert.deepEqual(Object.keys(data), ['schema', 'source', 'scope', 'kits', 'items', 'digest', 'hosts']);
  assert.equal(data.schema, 2);
  assert.deepEqual(data.source, { name: 'z-agent-kit', version: '' });
  assert.equal(data.scope, 'project');
  assert.match(data.digest, /^sha256:[a-f0-9]{64}$/);
  assert.deepEqual(data.kits.map(kit => kit.id), ['delegation', 'game-dev', 'general', 'luna', 'supercent', 'unity']);
  for (const kit of data.kits) {
    assert.deepEqual(kit, { id: kit.id, name: kit.id });
  }
  assert.ok(data.items.every(item => data.kits.some(kit => kit.id === item.kit)));
  const ids = data.items.map(item => item.id);
  assert.deepEqual(ids, [...ids].sort());
  assert.ok(data.items.find(item => item.id === skill));
  for (const item of data.items) {
    assert.deepEqual(Object.keys(item), ['id', 'kit', 'category', 'label', 'requires']);
  }
  const unity = data.items.find(item => item.id === 'unity/rules/z-unity-core.md');
  assert.ok(unity.requires.includes('unity/skills/z-unity-routing'));
  for (const host of ['claude', 'codex'])
    assert.deepEqual(data.hosts[host], { installed: false, kits: [], saved: false, selected: [], follows: null, error: null });
  assert.deepEqual(snapshot(f.base), before);
});
test('the digest is stable across runs', t => {
  const f = fixture(t);
  assert.equal(inventory(f).digest, inventory(f).digest);
});
test('a selected install reports the saved items and changes no file', t => {
  const f = fixture(t);
  assert.equal(f.invoke(['--target', 'claude', '--select', skill, '--json']).status, 0);
  const before = snapshot(f.base);
  const data = inventory(f);
  assert.deepEqual(data.hosts.claude, { installed: true, kits: ['general'], saved: true, selected: [skill], follows: null, error: null });
  assert.equal(data.hosts.codex.installed, false);
  assert.deepEqual(snapshot(f.base), before);
});
for (const host of ['codex', 'claude']) {
  for (const scope of [[], ['--global']]) {
    test(`${host}${scope.length ? ' global' : ''}: a kit-only install reports every owned item as unsaved`, t => {
      const f = fixture(t);
      assert.equal(f.invoke([...scope, '--target', host, '--kit', 'general', '--json']).status, 0);
      const data = inventory(f, [...scope, '--target', host]);
      assert.equal(data.hosts[host].installed, true);
      assert.equal(data.hosts[host].saved, false);
      assert.deepEqual(data.hosts[host].selected, data.items.filter(item => item.kit === 'general').map(item => item.id));
    });
  }
}
test('a follower reports its source', t => {
  const f = fixture(t);
  assert.equal(f.invoke(['--target', 'claude', '--select', skill, '--json']).status, 0);
  assert.equal(f.invoke(['--target', 'codex', '--follow', 'claude', '--json']).status, 0);
  const data = inventory(f);
  assert.equal(data.hosts.codex.follows, 'claude');
  assert.deepEqual(data.hosts.codex.selected, [skill]);
});
test('a corrupt lock fails only its own host', t => {
  const f = fixture(t);
  assert.equal(f.invoke(['--target', 'claude', '--select', skill, '--json']).status, 0);
  fs.mkdirSync(path.join(f.project, '.codex'));
  fs.writeFileSync(path.join(f.project, '.codex', 'zak-lock-z-agent-kit.json'), '{not json');
  const data = inventory(f);
  assert.match(data.hosts.codex.error, /corrupt host lock/);
  assert.deepEqual({ ...data.hosts.codex, error: null }, { installed: false, kits: [], saved: false, selected: [], follows: null, error: null });
  assert.equal(data.hosts.claude.installed, true);
});
test('global scope reads the disposable home', t => {
  const f = fixture(t);
  assert.equal(f.invoke(['--global', '--target', 'claude', '--select', skill, '--json']).status, 0);
  const before = snapshot(f.home);
  const data = inventory(f, ['--global', '--target', 'claude,codex']);
  assert.equal(data.scope, 'global');
  assert.deepEqual(data.hosts.claude.selected, [skill]);
  assert.equal(data.hosts.codex.installed, false);
  assert.deepEqual(snapshot(f.home), before);
});
test('the digest changes when an item requirement changes', t => {
  const f = fixture(t);
  const copy = path.join(f.base, 'kit');
  fs.cpSync(path.join(__dirname, 'fixtures/kits'), copy, { recursive: true });
  const run = () => JSON.parse(spawnSync(process.execPath, [path.join(__dirname, 'helpers/ship-kit.cjs'), '--kits-root', copy,
    '--inventory', '--json', '--target', 'claude'], { cwd: f.project, env: { PATH: process.env.PATH, HOME: f.home }, encoding: 'utf8' }).stdout);
  const before = run();
  fs.appendFileSync(path.join(copy, 'general/agents/skills/z-ste/SKILL.md'), '\nSee skill://z-codebase-memory\n');
  const after = run();
  assert.deepEqual(after.items.find(item => item.id === skill).requires, [other]);
  assert.notEqual(after.digest, before.digest);
});
test('inventory rejects lifecycle and selection flags', t => {
  const f = fixture(t);
  for (const extra of [['--update'], ['--select', skill], ['--check']])
    assert.equal(f.invoke(['--inventory', '--json', '--target', 'claude', ...extra]).status, 1, extra.join(' '));
});
