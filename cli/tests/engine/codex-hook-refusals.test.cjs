const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { codexHookSandbox } = require("./helpers/codex-hook-cli.cjs");
const { hashBytes } = require("../../src/kit-engine/core/install-lock");

const KIT = ["--kit", "general"];
const SCRIPT = ".codex/z-hooks/inject-context.cjs";
const bytes = (f, rel) => fs.readFileSync(f.path(rel));
const put = (f, rel, content) => { fs.mkdirSync(path.dirname(f.path(rel)), { recursive: true }); fs.writeFileSync(f.path(rel), content); };

test("a lock that lists a generated hook file as an ordinary entry is invalid and a forced uninstall deletes nothing", (t) => {
  const f = codexHookSandbox(t);
  const script = "#!/usr/bin/env node\n// my own script without the kit signature\n";
  put(f, SCRIPT, script);
  const now = new Date().toISOString();
  const lock = JSON.stringify({ lockVersion: 3, source: "z-agent-kit", target: "codex", scope: "repository", kitVersion: "", kits: ["general"],
    files: { [SCRIPT]: { hash: hashBytes(Buffer.from(script)), installedAt: now, updatedAt: now } } });
  put(f, ".codex/zak-lock-z-agent-kit.json", lock);
  for (const flags of [["--uninstall", "--force"], ["--uninstall"], ["--update", "--force"]]) {
    const result = f.project(...flags);
    assert.equal(result.code, 1, `${flags}: ${result.out}`);
    assert.match(result.out, /generated hook file and cannot be an ordinary entry/);
    assert.equal(bytes(f, SCRIPT).toString(), script, `${flags}: the script stays`);
    assert.equal(bytes(f, ".codex/zak-lock-z-agent-kit.json").toString(), lock, `${flags}: the lock stays`);
  }
});

/** Installs the kit, rewrites hooks.json with `damage`, and expects install and uninstall to refuse with the file untouched. */
function assertRefused(t, damage, pattern) {
  const f = codexHookSandbox(t);
  assert.equal(f.project(...KIT).code, 0);
  const damaged = damage(fs.readFileSync(f.path(".codex/hooks.json"), "utf8"));
  fs.writeFileSync(f.path(".codex/hooks.json"), damaged);
  const again = f.project(...KIT);
  assert.equal(again.code, 1, again.out);
  assert.match(again.out, pattern);
  const stuck = f.project("--uninstall");
  assert.equal(stuck.code, 2, stuck.out);
  assert.match(stuck.out, pattern);
  assert.equal(fs.readFileSync(f.path(".codex/hooks.json"), "utf8"), damaged, "hooks.json is untouched");
}

test("a duplicate key inside a handler or a group is refused untouched on install and on uninstall", (t) => {
  assertRefused(t, (text) => text.replace('"command": "node -e', '"command": "echo user", "command": "node -e'), /hooks\.json has duplicate \\?"command\\?" keys/);
  assertRefused(t, (text) => text.replace('"hooks": [', '"matcher": "a", "matcher": "b", "hooks": ['), /hooks\.json has duplicate \\?"matcher\\?" keys/);
});

test("a malformed matcher group or entry in a kit event array is refused untouched on install and on uninstall", (t) => {
  const append = (member) => (text) => text.replace('"SessionStart": [', `"SessionStart": [\n      ${member},`);
  assertRefused(t, append('{"hooks": {}}'), /SessionStart has a group whose hooks is not an array/);
  assertRefused(t, append("1"), /SessionStart has an entry that is not an object/);
  assertRefused(t, append('{"hooks": [null]}'), /SessionStart has a handler that is not an object/);
  const f = codexHookSandbox(t);
  const text = '{"hooks":{"SessionStart":[{"hooks":{}}]}}';
  put(f, ".codex/hooks.json", text);
  const refused = f.project(...KIT);
  assert.equal(refused.code, 1, refused.out);
  assert.match(refused.out, /SessionStart has a group whose hooks is not an array/);
  assert.equal(fs.readFileSync(f.path(".codex/hooks.json"), "utf8"), text);
  assert.equal(fs.existsSync(f.path(".codex/zak-lock-z-agent-kit.json")), false);
});
