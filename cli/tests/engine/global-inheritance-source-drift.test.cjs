const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { resolvePlacement } = require("../../src/kit-engine/global/global-inheritance");
const { snapshot } = require("./helpers/host-sandbox.cjs");
const KITS = path.join(__dirname, "fixtures/kits");

for (const name of ["codex", "claude"]) {
  test(`${name}: unrelated sticky-rule source drift does not block required general`, () => {
    const temp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "z-source-drift-"));
    const saved = { ...process.env };
    try {
      const home = path.join(temp, "home"), project = path.join(temp, "project"), kit = path.join(temp, "agents");
      fs.mkdirSync(home); fs.mkdirSync(project);
      for (const key of ["CODEX_HOME", "CLAUDE_CONFIG_DIR"])
        delete process.env[key];
      process.env.HOME = home;
      const install = spawnSync(process.execPath, [path.join(__dirname, "helpers/ship-kit.cjs"), "--global", "--target", name, "--kit", "general,unity"], {
        cwd: project, env: process.env, encoding: "utf8",
      });
      assert.equal(install.status, 0, install.stderr);
      const before = snapshot(home);
      fs.cpSync(KITS, kit, { recursive: true });
      const unity = path.join(kit, "unity/agents/rules/z-unity-core.md");
      fs.appendFileSync(unity, "\nAdditional current Unity invariant.\n");
      const core = resolvePlacement(kit, project, ["general"], { target: name });
      assert.deepEqual(core.issues, []);
      assert.deepEqual(core.inherited, ["general"]);
      assert.deepEqual(core.local, []);
      core.verify();
      const requiredUnity = resolvePlacement(kit, project, ["general", "unity"], { target: name });
      assert.ok(requiredUnity.issues.some(issue => issue.includes("global unity")));
      assert.deepEqual(requiredUnity.inherited, []);
      const routing = path.join(kit, "general/agents/rules/z-decision-and-delegation.md");
      fs.appendFileSync(routing, "\nAdditional current routing invariant.\n");
      const changedCore = resolvePlacement(kit, project, ["general"], { target: name });
      assert.ok(changedCore.issues.some(issue => issue.includes("global general")));
      assert.deepEqual(changedCore.inherited, []);
      assert.deepEqual(snapshot(home), before);
      assert.deepEqual(fs.readdirSync(project), []);
    } finally {
      for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
      Object.assign(process.env, saved);
      fs.rmSync(temp, { recursive: true, force: true });
    }
  });
}
