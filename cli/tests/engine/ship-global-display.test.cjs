const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { projectCliEnv } = require("./helpers/project-cli-env.cjs");
const ROOT = path.resolve(__dirname, "../..");

const exercise = `
const fs = require("node:fs"), path = require("node:path");
const { computePayload } = require("./src/kit-engine/core/install-payload");
const { runHost } = require("./src/kit-engine/hosts/shared/host-install-actions");
const source = computePayload(path.resolve("tests/engine/fixtures/kits"), ["general"]);
const root = process.env.CODEX_HOME, reports = [];
const args = { target: "codex", global: true, json: true, report: packet => reports.push(packet) };
runHost(root, source, ["general"], "0.4.0", args);
const keys = ["skills/z-codebase-memory/SKILL.md", "rules/z-decision-and-delegation.md"];
const files = [path.join(process.env.HOME, ".agents", keys[0]),
  path.join(root, "z-rules", "z-decision-and-delegation.md")];
for (const file of files) fs.appendFileSync(file, "\\nUSER EDIT\\n");
runHost(root, source, ["general"], "0.4.0", { ...args, update: true });
runHost(root, source, ["general"], "0.4.0", { ...args, uninstall: true });
console.log(JSON.stringify({ reports, keys, files, edited: files.map(file => fs.readFileSync(file, "utf8")) }));
process.exitCode = 0;
`;

test("global Codex results identify actual split-root files while JSON keeps ownership keys", t => {
  const isolated = projectCliEnv();
  t.after(isolated.cleanup);
  const root = path.join(isolated.home, "codex-control");
  const run = spawnSync(process.execPath, ["-e", exercise], {
    cwd: ROOT, env: { ...isolated.env, CODEX_HOME: root }, encoding: "utf8",
  });
  assert.equal(run.status, 0, run.stderr);
  const { reports: [installed, blocked, removed], keys, files, edited } = JSON.parse(run.stdout);
  for (const [index, key] of keys.entries()) {
    assert.ok(installed.json.operations.some(entry => entry.rel === key));
    assert.ok(installed.view.operations.some(entry => entry.rel === files[index]),
      `installation details point at the wrong file for ${key}`);
    for (const report of [blocked, removed]) {
      assert.ok(report.json.conflicts.some(entry => entry.rel === key));
      assert.ok(report.view.conflicts.some(entry => entry.rel === files[index]),
        `conflict instructions point at the wrong file for ${key}`);
    }
    assert.ok(removed.view.operations.some(entry => entry.action === "keep" && entry.rel === files[index]));
    assert.ok(edited[index].endsWith("\nUSER EDIT\n"));
  }
  assert.equal(blocked.view.status, "blocked; no files changed");
  assert.equal(removed.view.status, "incomplete removal; edited entries preserved");
  const lock = JSON.parse(fs.readFileSync(path.join(root, "zak-lock-z-agent-kit.json"), "utf8"));
  for (const key of keys) assert.ok(lock.files[key], "logical ownership key changed");
});
