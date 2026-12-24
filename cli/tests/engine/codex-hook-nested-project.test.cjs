const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { codexHookSandbox, scriptOf } = require("./helpers/codex-hook-cli.cjs");

const read = (file) => fs.readFileSync(file, "utf8");
const registered = (f, dir, event = "SessionStart") => JSON.parse(read(path.join(dir, ".codex/hooks.json"))).hooks[event][0].hooks[0].command;
const runCommand = (command, cwd) => spawnSync("sh", ["-c", command], { cwd, encoding: "utf8", input: JSON.stringify({ cwd }) });
const git = (cwd, ...args) => assert.equal(spawnSync("git", args, { cwd, encoding: "utf8" }).status, 0);

test("a project that becomes nested after install gets its handler rewritten in place and uninstalls clean", (t) => {
  const f = codexHookSandbox(t);
  const app = f.path("app");
  fs.mkdirSync(app);
  git(app, "init", "-q");
  const file = path.join(app, ".codex/hooks.json");
  fs.mkdirSync(path.dirname(file));
  const user = { type: "command", command: "echo user" };
  fs.writeFileSync(file, JSON.stringify({ hooks: { SessionStart: [{ hooks: [user] }] } }));
  assert.equal(f.at(app, "--kit", "general").code, 0);
  const before = JSON.parse(read(file)).hooks;
  assert.equal(scriptOf(before.SessionStart[1].hooks[0].command), ".codex/z-hooks/inject-context.cjs");
  fs.rmSync(path.join(app, ".git"), { recursive: true });
  git(f.root, "init", "-q");
  const updated = f.at(app, "--kit", "general");
  assert.equal(updated.code, 0, updated.out);
  const after = JSON.parse(read(file)).hooks;
  for (const event of ["SessionStart", "SubagentStart"]) {
    assert.equal(after[event].length, before[event].length, `${event}: one owned handler, replaced in place`);
    assert.equal(scriptOf(after[event].at(-1).hooks[0].command), "app/.codex/z-hooks/inject-context.cjs");
  }
  assert.deepEqual(after.SessionStart[0], { hooks: [user] });
  assert.equal(f.at(app, "--kit", "general", "--check").code, 0);
  assert.equal(f.at(app, "--uninstall").code, 0);
  assert.deepEqual(JSON.parse(read(file)), { hooks: { SessionStart: [{ hooks: [user] }], SubagentStart: [] } });
});

test("a kit-created hooks.json stays as kit-free residue after the project became nested, and a reinstall adds one handler per event", (t) => {
  const f = codexHookSandbox(t);
  const app = f.path("app");
  fs.mkdirSync(app);
  git(app, "init", "-q");
  assert.equal(f.at(app, "--kit", "general").code, 0);
  fs.rmSync(path.join(app, ".git"), { recursive: true });
  git(f.root, "init", "-q");
  assert.equal(f.at(app, "--uninstall").code, 0);
  assert.deepEqual(JSON.parse(read(path.join(app, ".codex/hooks.json"))), { hooks: { SessionStart: [], SubagentStart: [] } });
  assert.equal(fs.existsSync(path.join(app, ".codex/z-hooks/inject-context.cjs")), false);
  assert.equal(f.at(app, "--kit", "general").code, 0);
  const again = JSON.parse(read(path.join(app, ".codex/hooks.json"))).hooks;
  for (const event of ["SessionStart", "SubagentStart"]) assert.equal(again[event].length, 1, event);
});

const ROOT_LINE = /^zAgentKit install root: (.+)$/m;
const pointers = (text) => [...text.matchAll(/(?:^|[\s(`])(\.(?:codex|agents)\/[\w./-]+?\.(?:md|toml|cjs))(?=[\s:)`.,]|$)/gm)].map((match) => match[1]);

test("a nested project hook names the absolute install root and every pointer resolves from it", (t) => {
  const f = codexHookSandbox(t);
  git(f.root, "init", "-q");
  const app = f.path("apps/web");
  fs.mkdirSync(path.join(app, "src"), { recursive: true });
  assert.equal(f.at(app, "--kit", "general").code, 0);
  const command = registered(f, app);
  for (const cwd of [f.root, app, path.join(app, "src")]) {
    const out = runCommand(command, cwd);
    const context = JSON.parse(out.stdout).hookSpecificOutput.additionalContext;
    assert.equal(context.split("\n")[0], `zAgentKit install root: ${app}`, cwd);
    assert.match(context, /Paths below are relative to the zAgentKit install root named in the first line of this message/);
    const found = pointers(context);
    assert.ok(found.length >= 3, found.join());
    for (const rel of found) assert.ok(fs.existsSync(path.join(ROOT_LINE.exec(context)[1], rel)), `${rel} from ${cwd}`);
  }
});

test("the global hook prints no install root line and keeps its absolute-path sentence", (t) => {
  const f = codexHookSandbox(t);
  assert.equal(f.global("--kit", "general").code, 0);
  const script = path.join(f.home, ".codex/z-hooks/inject-context.cjs");
  const context = JSON.parse(f.hook(script, ["SessionStart", "--global"], f.home).stdout).hookSpecificOutput.additionalContext;
  assert.doesNotMatch(context, ROOT_LINE);
  assert.match(context, /Installed skill and rulebook paths below are absolute user-level paths/);
});
