const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { codexHookSandbox, scriptOf, segmentsOf } = require("./helpers/codex-hook-cli.cjs");
const { hookCommand, isOwnedHandler, posix } = require("../../src/kit-engine/hosts/shared/codex-hook-assets");
const { addEntries } = require("../../src/kit-engine/hosts/shared/hooks-json-edit");

const read = (file) => fs.readFileSync(file, "utf8");
const registered = (f, dir, event = "SessionStart") => JSON.parse(read(path.join(dir, ".codex/hooks.json"))).hooks[event][0].hooks[0].command;
const runCommand = (command, cwd) => spawnSync("sh", ["-c", command], { cwd, encoding: "utf8", input: JSON.stringify({ cwd }) });
const SAFE_COMMAND = /^node -e "[A-Za-z0-9 _.,;:?(){}[\]'=+/-]*"$/;
const git = (cwd, ...args) => assert.equal(spawnSync("git", args, { cwd, encoding: "utf8" }).status, 0);

test("a nested project install registers a command that finds its script from any directory in the repository", (t) => {
  const f = codexHookSandbox(t);
  git(f.root, "init", "-q");
  const app = f.path("apps/web");
  fs.mkdirSync(path.join(app, "src"), { recursive: true });
  const result = f.at(app, "--kit", "general");
  assert.equal(result.code, 0, result.out);
  const command = registered(f, app);
  assert.equal(scriptOf(command), "apps/web/.codex/z-hooks/inject-context.cjs");
  for (const cwd of [app, path.join(app, "src"), f.root]) {
    const out = runCommand(command, cwd);
    assert.match(out.stdout, /additionalContext.*Task routing is instruction-based/, `${cwd}: ${out.stderr}`);
  }
  assert.equal(f.at(app, "--kit", "general", "--check").code, 0, "the command stays constant for this location");
  assert.equal(registered(f, app), command);
});

test("a nested project directory with an odd name still runs its registered command from the git root and from the install dir", (t) => {
  const names = process.platform === "win32" ? ["..service"] : ["..service", "back\\slash", "x\\..\\y"];
  for (const name of names) {
    const f = codexHookSandbox(t);
    git(f.root, "init", "-q");
    const app = f.path(name);
    fs.mkdirSync(app);
    const result = f.at(app, "--kit", "general");
    assert.equal(result.code, 0, `${name}: ${result.out}`);
    const command = registered(f, app);
    assert.deepEqual(segmentsOf(command), [name, ".codex", "z-hooks", "inject-context.cjs"]);
    assert.match(command, SAFE_COMMAND);
    for (const cwd of [f.root, app]) {
      const out = runCommand(command, cwd);
      assert.match(out.stdout, /additionalContext.*Task routing is instruction-based/, `${name} from ${cwd}: ${out.stderr}`);
    }
    assert.equal(f.at(app, "--kit", "general", "--check").code, 0, name);
    assert.equal(registered(f, app), command, "the command stays constant");
  }
});

test("a global install under a HOME that holds a literal backslash registers a command that runs", (t) => {
  if (process.platform === "win32") return t.skip("a backslash separates path segments on Windows");
  const f = codexHookSandbox(t, { homeName: "ho\\me" });
  assert.equal(f.global("--kit", "general").code, 0);
  const hooks = JSON.parse(read(path.join(f.home, ".codex/hooks.json"))).hooks;
  for (const event of ["SessionStart", "SubagentStart"]) {
    const command = hooks[event][0].hooks[0].command;
    assert.match(command, SAFE_COMMAND);
    assert.equal(scriptOf(command), `${f.home}/.codex/z-hooks/inject-context.cjs`);
    const out = runCommand(command, f.root);
    assert.match(out.stdout, /additionalContext/, `${event}: ${out.stderr}`);
  }
});

test("a project whose git root ends in a space registers a command that runs", (t) => {
  if (process.platform === "win32") return t.skip("Windows drops a trailing space from a directory name");
  const f = codexHookSandbox(t);
  const repo = f.path("repo ");
  fs.mkdirSync(path.join(repo, "src"), { recursive: true });
  git(repo, "init", "-q");
  assert.equal(f.at(repo, "--kit", "general").code, 0);
  const command = registered(f, repo);
  assert.deepEqual(segmentsOf(command), [".codex", "z-hooks", "inject-context.cjs"]);
  assert.match(command, SAFE_COMMAND);
  for (const cwd of [repo, path.join(repo, "src")]) {
    const out = runCommand(command, cwd);
    assert.match(out.stdout, /additionalContext.*Task routing is instruction-based/, `${cwd}: ${out.stderr}`);
  }
});

test("a project install at the git root keeps the plain command, and a non-repository install still works from its root", (t) => {
  const rooted = codexHookSandbox(t);
  git(rooted.root, "init", "-q");
  assert.equal(rooted.project("--kit", "general").code, 0);
  assert.equal(scriptOf(registered(rooted, rooted.root)), ".codex/z-hooks/inject-context.cjs");
  const plain = codexHookSandbox(t);
  assert.equal(plain.project("--kit", "general").code, 0);
  assert.match(runCommand(registered(plain, plain.root), plain.root).stdout, /additionalContext/);
});

test("the registered command is one node -e string that sh, cmd and PowerShell parse the same way", (t) => {
  const f = codexHookSandbox(t);
  git(f.root, "init", "-q");
  const odd = f.path('my "app" $HOME');
  fs.mkdirSync(odd);
  assert.equal(f.at(odd, "--kit", "general").code, 0);
  assert.equal(f.global("--kit", "general").code, 0);
  const commands = [registered(f, odd), JSON.parse(read(path.join(f.home, ".codex/hooks.json"))).hooks.SubagentStart[0].hooks[0].command];
  for (const command of commands) {
    assert.match(command, SAFE_COMMAND);
    assert.doesNotMatch(command, /\|\||&&/);
  }
  assert.match(runCommand(commands[0], odd).stdout, /additionalContext/, "a path with quotes and a dollar sign still runs");
});

test("a Windows install registers forward-slash paths and the same command is recognized by its sentinel", () => {
  const rootDir = path.win32.join("C:\\Users\\me", ".codex"), target = { scope: "user", rootDir };
  const command = hookCommand(target, "SessionStart", undefined, true);
  assert.match(command, SAFE_COMMAND);
  assert.equal(scriptOf(command), "C:/Users/me/.codex/z-hooks/inject-context.cjs");
  assert.equal(command, hookCommand({ scope: "user", rootDir: "C:/Users/me/.codex" }, "SessionStart", undefined, true));
  assert.equal(posix(path.win32.join("apps", "web")), "apps/web");
  const handler = { type: "command", command };
  assert.equal(isOwnedHandler(handler), true);
  const text = JSON.stringify({ hooks: { SessionStart: [{ hooks: [handler] }] } });
  assert.deepEqual(addEntries(text, { SessionStart: { hooks: [handler] } }, isOwnedHandler), { text }, "a reinstall does not duplicate the entry");
});

test("a user command that only resembles the kit command is never taken for it", () => {
  const target = { scope: "user", rootDir: "/home/me/.codex" };
  const command = hookCommand(target, "SessionStart");
  for (const lookalike of [
    { type: "command", statusMessage: "zAgentKit context", command: `${command.slice(0, -1)}-backup"`.replace("zak-context-hook", "zak-context-hook-backup") },
    { type: "command", statusMessage: "zAgentKit context", command: command.replace("'zak-context-hook';", "") },
    { type: "command", statusMessage: "zAgentKit context", command: ` ${command}` },
    { type: "command", statusMessage: "zAgentKit context", command: "echo user" },
  ]) {
    assert.equal(isOwnedHandler(lookalike), false, lookalike.command);
    const text = JSON.stringify({ hooks: { SessionStart: [{ hooks: [lookalike] }] } });
    const added = addEntries(text, { SessionStart: { hooks: [{ type: "command", command }] } }, isOwnedHandler);
    assert.equal(JSON.parse(added.text).hooks.SessionStart.length, 2, "the lookalike stays and the kit entry is added");
  }
});

test("a reinstall converges to exactly one entry when two kit copies exist", () => {
  const target = { scope: "user", rootDir: "/home/me/.codex" };
  const command = hookCommand(target, "SessionStart");
  const kit = { type: "command", command }, user = { type: "command", command: "echo user" };
  const text = JSON.stringify({ hooks: { SessionStart: [{ hooks: [kit] }, { hooks: [user, kit] }, { hooks: [kit] }] } });
  const { text: fixed } = addEntries(text, { SessionStart: { hooks: [kit] } }, isOwnedHandler);
  assert.deepEqual(JSON.parse(fixed).hooks.SessionStart, [{ hooks: [kit] }, { hooks: [user] }]);
});

test("uninstall removes the kit handler and keeps a user handler that was added to the same group", (t) => {
  const f = codexHookSandbox(t);
  assert.equal(f.project("--kit", "general").code, 0);
  const file = f.path(".codex/hooks.json");
  const hooks = JSON.parse(read(file));
  hooks.hooks.SessionStart[0].hooks.push({ type: "command", command: "echo user" });
  fs.writeFileSync(file, JSON.stringify(hooks, null, 2) + "\n");
  assert.equal(f.project("--uninstall").code, 0);
  assert.deepEqual(JSON.parse(read(file)), { hooks: { SessionStart: [{ hooks: [{ type: "command", command: "echo user" }] }], SubagentStart: [] } });
  assert.equal(fs.existsSync(f.path(".codex/z-hooks/inject-context.cjs")), false);
});

test("a hooks.json with duplicate keys blocks the install and is left untouched", (t) => {
  const f = codexHookSandbox(t);
  const text = '{"hooks":{"SessionStart":[]},"hooks":{}}';
  fs.mkdirSync(f.path(".codex"));
  fs.writeFileSync(f.path(".codex/hooks.json"), text);
  const result = f.project("--kit", "general");
  assert.equal(result.code, 1);
  assert.match(result.report.issues.join("\n"), /hooks\.json has duplicate "hooks" keys/);
  assert.equal(read(f.path(".codex/hooks.json")), text);
});
