/** --source-name makes one kit folder the source: it names the lock and markers and limits the kits to that one. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { projectCliEnv } = require("./helpers/project-cli-env.cjs");
const KITS = path.join(__dirname, "fixtures/kits");

function project(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "z-source-name-")));
  const isolated = projectCliEnv();
  t.after(() => { fs.rmSync(dir, { recursive: true, force: true }); isolated.cleanup(); });
  const ship = (args, root = KITS) => {
    const r = spawnSync(process.execPath, [path.join(__dirname, "helpers/ship-kit.cjs"), "--kits-root", root, ...args],
      { encoding: "utf8", cwd: os.tmpdir(), env: isolated.env });
    return { code: r.status, out: `${r.stdout || ""}${r.stderr || ""}`, stdout: r.stdout };
  };
  return { dir, home: isolated.home, ship };
}
const lock = file => JSON.parse(fs.readFileSync(file, "utf8"));

test("two kit sources of one installer coexist on both hosts and uninstall independently", t => {
  const { dir, ship } = project(t);
  for (const name of ["general", "unity"]) {
    const result = ship([dir, "--target", "claude,codex", "--source-name", name, "--json"]);
    assert.equal(result.code, 0, result.out);
  }
  for (const host of ["claude", "codex"]) {
    for (const name of ["general", "unity"]) {
      const value = lock(path.join(dir, `.${host}`, `zak-lock-${name}.json`));
      assert.equal(value.source, name);
      assert.deepEqual(value.kits, [name]);
      assert.ok(Object.values(value.files).every(entry => entry.kit === name || entry.kit === undefined));
    }
    assert.equal(fs.existsSync(path.join(dir, `.${host}`, "zak-lock-z-agent-kit.json")), false);
  }
  assert.equal(fs.existsSync(path.join(dir, "AGENTS.md")), false);
  for (const name of ["general", "unity"]) assert.ok(fs.existsSync(path.join(dir, `.codex/z-hooks/context/${name}.md`)), name);
  const removed = ship([dir, "--target", "claude,codex", "--source-name", "unity", "--uninstall", "--json"]);
  assert.equal(removed.code, 0, removed.out);
  for (const host of ["claude", "codex"]) {
    assert.equal(fs.existsSync(path.join(dir, `.${host}`, "zak-lock-unity.json")), false);
    assert.ok(fs.existsSync(path.join(dir, `.${host}`, "zak-lock-general.json")));
  }
  assert.equal(fs.existsSync(path.join(dir, ".codex/z-hooks/context/unity.md")), false);
  assert.ok(fs.existsSync(path.join(dir, ".codex/z-hooks/context/general.md")));
  assert.ok(fs.existsSync(path.join(dir, ".codex/z-hooks/inject-context.cjs")), "the shared hook script stays for the remaining source");
  const check = ship([dir, "--target", "claude,codex", "--source-name", "general", "--check", "--json"]);
  assert.equal(check.code, 0, check.out);
});

test("a global install of a kit source uses its name for the lock and its hook context file", t => {
  const { home, ship } = project(t);
  const result = ship(["--global", "--target", "codex", "--source-name", "general", "--json"]);
  assert.equal(result.code, 0, result.out);
  assert.equal(lock(path.join(home, ".codex", "zak-lock-general.json")).source, "general");
  assert.equal(fs.existsSync(path.join(home, ".codex", "AGENTS.md")), false);
  assert.ok(fs.existsSync(path.join(home, ".codex", "z-hooks/context/general.md")));
});

test("a kit source offers only its own kit", t => {
  const { dir, ship } = project(t);
  const other = ship([dir, "--target", "claude", "--source-name", "unity", "--kit", "general", "--json"]);
  assert.equal(other.code, 1);
  assert.match(other.out, /unknown kit general \(available: unity\)/);
  const select = ship([dir, "--target", "claude", "--source-name", "unity", "--select", "general/skills/z-ste", "--json"]);
  assert.equal(select.code, 1);
  assert.match(select.out, /unknown kit general/);
  assert.equal(fs.existsSync(path.join(dir, ".claude")), false);
  const unknown = ship([dir, "--target", "claude", "--source-name", "nope", "--json"]);
  assert.equal(unknown.code, 1);
  assert.match(unknown.out, /unknown kit source nope: no kit folder nope with skills, rules or agents/);
  const inventory = ship([dir, "--inventory", "--json", "--target", "claude", "--source-name", "unity"]);
  assert.equal(inventory.code, 0, inventory.out);
  const value = JSON.parse(inventory.stdout);
  assert.equal(value.source.name, "unity");
  assert.deepEqual(value.kits.map(kit => kit.id), ["unity"]);
  assert.ok(value.items.length > 0 && value.items.every(item => item.kit === "unity" && item.id.startsWith("unity/")));
});

// A copy of the kits whose supercent kit folder is renamed: the folder name is the kit id.
function renamedKits(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "z-renamed-kit-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.cpSync(path.join(KITS, "supercent"), path.join(root, "team-overlay"), { recursive: true });
  return root;
}

test("a renamed kit folder installs under its folder name", t => {
  const root = renamedKits(t);
  const { dir, ship } = project(t);
  const result = ship([dir, "--target", "claude", "--source-name", "team-overlay", "--json"], root);
  assert.equal(result.code, 0, result.out);
  const value = lock(path.join(dir, ".claude", "zak-lock-team-overlay.json"));
  assert.deepEqual(value.kits, ["team-overlay"]);
  assert.ok(Object.values(value.files).some(entry => entry.kit === "team-overlay"));
  const byOldName = ship([dir, "--target", "claude", "--source-name", "supercent", "--json"], root);
  assert.equal(byOldName.code, 1);
  assert.match(byOldName.out, /no kit folder supercent/);
});

// The shared context preamble is one file that the kit sources of a project share.
const count = (text, token) => text.split(token).length - 1;
for (const scope of ["project", "global"]) {
  test(`kit sources of one installer share one hook preamble, script and registration (${scope})`, t => {
    const { dir, home, ship } = project(t);
    const where = scope === "global" ? ["--global"] : [dir];
    const lockDir = scope === "global" ? path.join(home, ".codex") : path.join(dir, ".codex");
    const hooks = path.join(lockDir, "z-hooks");
    const run = (name, ...extra) => {
      const result = ship([...where, "--target", "codex", "--source-name", name, "--json", ...extra]);
      assert.equal(result.code, 0, result.out);
    };
    const registration = () => fs.readFileSync(path.join(lockDir, "hooks.json"), "utf8");
    run("general");
    run("unity");
    const intro = "generated by ship-kit";
    assert.equal(count(fs.readFileSync(path.join(hooks, "context/_shared.md"), "utf8"), intro), 1);
    for (const name of ["general", "unity"]) {
      const value = lock(path.join(lockDir, `zak-lock-${name}.json`));
      assert.equal(value.hooks.context, true, `${name} records that it installed its own context file`);
      assert.deepEqual(Object.keys(value.files).filter((key) => key.includes("z-hooks")), [], "generated hook files are not tracked per file");
      assert.ok(fs.existsSync(path.join(hooks, `context/${name}.md`)));
    }
    assert.equal(count(registration(), '"zAgentKit context"'), 2, "one entry per event, not per source");
    run("unity", "--uninstall");
    assert.equal(fs.existsSync(path.join(hooks, "context/unity.md")), false);
    assert.equal(count(fs.readFileSync(path.join(hooks, "context/_shared.md"), "utf8"), intro), 1);
    assert.equal(count(registration(), '"zAgentKit context"'), 2, "the remaining source keeps the registration");
    run("general", "--check");
    run("general", "--uninstall");
    assert.equal(fs.existsSync(path.join(hooks, "context/_shared.md")), false);
    assert.equal(fs.existsSync(path.join(hooks, "inject-context.cjs")), false);
    assert.deepEqual(JSON.parse(registration()), { hooks: { SessionStart: [], SubagentStart: [] } }, "the last uninstall leaves hooks.json without handlers");
  });
}

test("a signed generated hook file that was edited is rewritten on update and removed with the last source", t => {
  const { dir, ship } = project(t);
  const run = (...extra) => ship([dir, "--target", "codex", "--source-name", "general", "--json", ...extra]);
  assert.equal(run().code, 0);
  const file = path.join(dir, ".codex/z-hooks/context/_shared.md");
  const original = fs.readFileSync(file, "utf8");
  fs.writeFileSync(file, original + "edited\n");
  assert.equal(run().code, 0);
  assert.equal(fs.readFileSync(file, "utf8"), original);
  fs.writeFileSync(file, original.split("\n")[0] + "\nedited");
  assert.equal(run("--uninstall").code, 0);
  assert.equal(fs.existsSync(file), false);
  assert.equal(fs.existsSync(path.join(dir, ".codex/z-hooks/context/general.md")), false);
});
