const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { codexHookSandbox, scriptOf } = require("./helpers/codex-hook-cli.cjs");

const read = (file) => fs.readFileSync(file, "utf8");
const json = (file) => JSON.parse(read(file));
const KIT = ["--kit", "general"];
const hookEntry = (event) => ({ hooks: [{ type: "command", command: `node "legacy/${event}.cjs"`, timeout: 5 }] });
// Pretty-printed with an escaped ampersand, the way Codex-written hooks.json files look.
const PREEXISTING = '{\n  "hooks": {\n    "SessionStart": [\n      {"hooks":[{"type":"command","command":"a \\u0026 b"}]}\n    ],\n    "Stop": []\n  },\n  "other": true\n}\n';

test("a project install registers one hook per event and never creates AGENTS.md or config.toml", (t) => {
  const f = codexHookSandbox(t);
  const result = f.project(...KIT);
  assert.equal(result.code, 0, result.out);
  assert.equal(fs.existsSync(f.path("AGENTS.md")), false);
  assert.equal(fs.existsSync(f.path(".codex/config.toml")), false);
  assert.equal(fs.existsSync(path.join(f.home, ".codex/config.toml")), false);
  const { hooks } = json(f.path(".codex/hooks.json"));
  assert.deepEqual(Object.keys(hooks).sort(), ["SessionStart", "SubagentStart"]);
  for (const event of Object.keys(hooks)) {
    assert.equal(hooks[event].length, 1);
    const [entry] = hooks[event][0].hooks;
    assert.equal(entry.statusMessage, "zAgentKit context");
    assert.ok(entry.command.startsWith(`node -e "'zak-context-hook';`), "the command starts with the ownership sentinel");
    assert.equal(scriptOf(entry.command), ".codex/z-hooks/inject-context.cjs");
    assert.ok(entry.command.includes(`,'${event}'`), entry.command);
  }
  assert.match(result.out, /trust the zAgentKit hooks once in the Codex TUI\. codex exec skips untrusted hooks/);
  assert.deepEqual(json(f.path(".codex/zak-lock-z-agent-kit.json")).hooks, { path: ".codex/hooks.json", context: true });
});

test("the hook prints hookSpecificOutput for both events: the preamble, strong pointers and no rule body", (t) => {
  const f = codexHookSandbox(t);
  assert.equal(f.project(...KIT).code, 0);
  const script = f.path(".codex/z-hooks/inject-context.cjs");
  for (const event of ["SessionStart", "SubagentStart"]) {
    const out = f.hook(script, [event], f.root);
    assert.equal(out.status, 0, out.stderr);
    const { hookSpecificOutput } = JSON.parse(out.stdout);
    assert.equal(hookSpecificOutput.hookEventName, event);
    const text = hookSpecificOutput.additionalContext;
    assert.match(text, /Task routing is instruction-based/);
    assert.match(text, /Always apply \.codex\/z-rules\/z-karpathy-coding\.md: read it at session start, before your first task\./);
    assert.ok(!text.includes(read(f.path(".codex/z-rules/z-karpathy-coding.md")).slice(0, 300)));
    assert.ok(Buffer.byteLength(text) < 9000);
  }
  const inputEvent = f.hook(script, [], f.root);
  assert.equal(inputEvent.stdout, "", "no event means no output");
});

test("the global hook stays silent inside a project that a real install created, even from a subdirectory", (t) => {
  const f = codexHookSandbox(t);
  assert.equal(f.global(...KIT).code, 0);
  const script = path.join(f.home, ".codex/z-hooks/inject-context.cjs");
  const nested = f.path("src/deep");
  fs.mkdirSync(nested, { recursive: true });
  const globalOutput = (cwd) => f.hook(script, ["SessionStart", "--global"], cwd).stdout;
  for (const cwd of [f.root, nested, f.home]) assert.match(globalOutput(cwd), /additionalContext/, `${cwd}: no project install yet`);
  assert.equal(f.project(...KIT).code, 0);
  assert.equal(fs.existsSync(f.path(".codex/z-project.json")), false, "a real install writes no marker");
  for (const cwd of [f.root, nested]) assert.equal(globalOutput(cwd), "", cwd);
  assert.match(globalOutput(f.home), /additionalContext/, "the global install's own context folder never counts as a project");
  assert.match(f.hook(f.path(".codex/z-hooks/inject-context.cjs"), ["SessionStart"], f.root).stdout, /additionalContext/, "a project hook never skips");
  const command = json(path.join(f.home, ".codex/hooks.json")).hooks.SessionStart[0].hooks[0].command;
  assert.equal(scriptOf(command), script.replaceAll("\\", "/"));
  assert.ok(command.includes(",'SessionStart','--global']"), command);
});

test("the global hook stops looking for a project install at the git root", (t) => {
  const f = codexHookSandbox(t);
  assert.equal(f.global(...KIT).code, 0);
  assert.equal(f.project(...KIT).code, 0);
  const inner = f.path("vendor/lib");
  fs.mkdirSync(path.join(inner, ".git"), { recursive: true });
  const script = path.join(f.home, ".codex/z-hooks/inject-context.cjs");
  assert.match(f.hook(script, ["SessionStart", "--global"], inner).stdout, /additionalContext/);
});

test("a hand-made project marker also silences the global hook", (t) => {
  const f = codexHookSandbox(t);
  assert.equal(f.global(...KIT).code, 0);
  const script = path.join(f.home, ".codex/z-hooks/inject-context.cjs");
  fs.mkdirSync(f.path(".codex"), { recursive: true });
  fs.writeFileSync(f.path(".codex/z-project.json"), "{}");
  assert.equal(f.hook(script, ["SessionStart", "--global"], f.root).stdout, "");
});

test("existing hook entries keep their index and bytes, ours are appended at the end", (t) => {
  const f = codexHookSandbox(t);
  const before = { hooks: { SessionStart: [hookEntry("a"), hookEntry("b")], SubagentStart: [hookEntry("c")], Stop: [hookEntry("d")] }, keep: [1, 2] };
  fs.mkdirSync(f.path(".codex"));
  fs.writeFileSync(f.path(".codex/hooks.json"), JSON.stringify(before, null, 2) + "\n");
  assert.equal(f.project(...KIT).code, 0);
  const after = json(f.path(".codex/hooks.json"));
  for (const event of ["SessionStart", "SubagentStart"]) {
    const owned = after.hooks[event].at(-1);
    assert.equal(owned.hooks[0].statusMessage, "zAgentKit context");
    assert.deepEqual(after.hooks[event].slice(0, -1), before.hooks[event]);
  }
  assert.deepEqual(after.hooks.Stop, before.hooks.Stop);
  assert.deepEqual(after.keep, before.keep);
  assert.equal(f.project("--check").code, 0, "a second run adds nothing");
  assert.equal(json(f.path(".codex/hooks.json")).hooks.SessionStart.length, 3);
});

test("uninstall leaves the user's own hooks.json content, never deletes the file, and a kit-created one stays as kit-free residue", (t) => {
  const f = codexHookSandbox(t);
  fs.mkdirSync(f.path(".codex"));
  fs.writeFileSync(f.path(".codex/hooks.json"), PREEXISTING);
  assert.equal(f.project(...KIT).code, 0);
  assert.notEqual(read(f.path(".codex/hooks.json")), PREEXISTING);
  assert.ok(read(f.path(".codex/hooks.json")).startsWith(PREEXISTING.slice(0, PREEXISTING.indexOf("\n    ],\n    \"Stop\""))));
  assert.equal(f.project("--uninstall").code, 0);
  const left = read(f.path(".codex/hooks.json"));
  const expected = JSON.parse(PREEXISTING);
  expected.hooks.SubagentStart = [];
  assert.deepEqual(JSON.parse(left), expected, "the kit's handlers are gone; its empty event array stays");
  assert.deepEqual(JSON.parse(left).hooks.SessionStart, JSON.parse(PREEXISTING).hooks.SessionStart);
  for (const rel of ["z-hooks/inject-context.cjs", "z-hooks/context/_shared.md", "z-hooks/context/z-agent-kit.md"]) assert.equal(fs.existsSync(f.path(".codex", rel)), false, rel);
  fs.rmSync(f.path(".codex/hooks.json"));
  assert.equal(f.project(...KIT).code, 0);
  assert.equal(f.project("--uninstall").code, 0);
  assert.deepEqual(json(f.path(".codex/hooks.json")), { hooks: { SessionStart: [], SubagentStart: [] } });
});

test("a hooks.json that is not valid or has the wrong shape blocks the install untouched", (t) => {
  for (const text of ["{ not json", "[]", '{"hooks":[]}', '{"hooks":{"SessionStart":{}}}']) {
    const f = codexHookSandbox(t);
    fs.mkdirSync(f.path(".codex"));
    fs.writeFileSync(f.path(".codex/hooks.json"), text);
    const result = f.project(...KIT);
    assert.equal(result.code, 1, text);
    assert.match(result.out, /hooks\.json/);
    assert.equal(read(f.path(".codex/hooks.json")), text);
    assert.equal(fs.existsSync(f.path(".codex/zak-lock-z-agent-kit.json")), false);
  }
});

test("a hooks.json that holds a byte which is not UTF-8 is refused untouched on install and on uninstall", (t) => {
  /** The text with its first `#` replaced by a raw 0xFF byte. */
  const withBadByte = (text) => { const bytes = Buffer.from(text), at = bytes.indexOf("#"); return Buffer.concat([bytes.subarray(0, at), Buffer.from([0xff]), bytes.subarray(at + 1)]); };
  const f = codexHookSandbox(t);
  fs.mkdirSync(f.path(".codex"));
  const bad = withBadByte('{"note":"x#"}\n');
  fs.writeFileSync(f.path(".codex/hooks.json"), bad);
  const refused = f.project(...KIT);
  assert.equal(refused.code, 1, refused.out);
  assert.match(refused.out, /hooks\.json is not valid UTF-8/);
  assert.ok(fs.readFileSync(f.path(".codex/hooks.json")).equals(bad), "the bytes are untouched");
  assert.equal(fs.existsSync(f.path(".codex/zak-lock-z-agent-kit.json")), false);
  fs.writeFileSync(f.path(".codex/hooks.json"), '{"note":"x#"}\n');
  assert.equal(f.project(...KIT).code, 0);
  const broken = withBadByte(read(f.path(".codex/hooks.json")));
  fs.writeFileSync(f.path(".codex/hooks.json"), broken);
  const stuck = f.project("--uninstall");
  assert.equal(stuck.code, 2, "an uninstall that cannot finish exits 2");
  assert.match(stuck.out, /hooks\.json is not valid UTF-8/);
  assert.ok(fs.readFileSync(f.path(".codex/hooks.json")).equals(broken), "the bytes are untouched");
  assert.ok(json(f.path(".codex/zak-lock-z-agent-kit.json")).hooks, "the lock keeps the hooks record, so a rerun after the repair finishes the job");
});

test("the last of several kit sources to uninstall removes the shared registration, whichever installed first", (t) => {
  const f = codexHookSandbox(t);
  fs.mkdirSync(f.path(".codex"));
  fs.writeFileSync(f.path(".codex/hooks.json"), PREEXISTING);
  for (const name of ["general", "unity"]) assert.equal(f.project("--source-name", name).code, 0);
  const count = () => read(f.path(".codex/hooks.json")).split('"zAgentKit context"').length - 1;
  assert.equal(count(), 2);
  assert.equal(f.project("--source-name", "general", "--uninstall").code, 0);
  assert.equal(count(), 2, "unity still needs the registration");
  assert.ok(fs.existsSync(f.path(".codex/z-hooks/inject-context.cjs")));
  assert.equal(f.project("--source-name", "unity", "--uninstall").code, 0);
  assert.equal(count(), 0);
  assert.deepEqual(json(f.path(".codex/hooks.json")).hooks.SessionStart, JSON.parse(PREEXISTING).hooks.SessionStart, "the user's own handler stays");
  assert.equal(fs.existsSync(f.path(".codex/z-hooks/inject-context.cjs")), false);
});
