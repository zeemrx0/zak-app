const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { codexHookSandbox } = require("./helpers/codex-hook-cli.cjs");
const { SIGNATURES } = require("../../src/kit-engine/hosts/shared/codex-hook-assets");

const read = (file) => fs.readFileSync(file, "utf8");
const MESSAGE = /global startup coverage is missing or edited/;

/** A global general install and the paths of its hook files, plus the project install that would inherit it. */
function globalGeneral(t) {
  const f = codexHookSandbox(t);
  assert.equal(f.global("--kit", "general").code, 0);
  const home = path.join(f.home, ".codex");
  return { f, script: path.join(home, "z-hooks/inject-context.cjs"), hooks: path.join(home, "hooks.json") };
}
const withoutEvent = (file, event) => {
  const json = JSON.parse(read(file));
  delete json.hooks[event];
  fs.writeFileSync(file, JSON.stringify(json, null, 2) + "\n");
};

test("a healthy global install is inherited by a project install", (t) => {
  const { f } = globalGeneral(t);
  const result = f.project("--kit", "general");
  assert.equal(result.code, 0, result.out);
  assert.deepEqual(result.report.inherited, ["general"]);
});

test("global coverage fails when the script lost its signature, whatever else is intact", (t) => {
  const { f, script } = globalGeneral(t);
  fs.writeFileSync(script, read(script).replace(SIGNATURES.script, "#!/usr/bin/env node\n"));
  const result = f.project("--kit", "general");
  assert.equal(result.code, 1);
  assert.match(result.report.issues.join("\n"), MESSAGE);
});

test("global coverage needs an owned handler for both events, not just one", (t) => {
  for (const event of ["SessionStart", "SubagentStart"]) {
    const { f, hooks } = globalGeneral(t);
    withoutEvent(hooks, event);
    const result = f.project("--kit", "general");
    assert.equal(result.code, 1, event);
    assert.match(result.report.issues.join("\n"), MESSAGE, event);
  }
});

test("global coverage fails when hooks.json is missing or holds only a user handler", (t) => {
  const { f, hooks } = globalGeneral(t);
  fs.writeFileSync(hooks, JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: "command", command: "echo user" }] }], SubagentStart: [{ hooks: [{ type: "command", command: "echo user" }] }] } }));
  assert.match(f.project("--kit", "general").report.issues.join("\n"), MESSAGE);
  fs.rmSync(hooks);
  assert.match(f.project("--kit", "general").report.issues.join("\n"), MESSAGE);
});
