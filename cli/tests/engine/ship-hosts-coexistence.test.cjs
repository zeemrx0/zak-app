const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { projectCliEnv } = require("./helpers/project-cli-env.cjs");
const {
  fixture,
  put,
  snapshot,
  cleanup,
} = require("./helpers/host-sandbox.cjs");
const SHIP = path.resolve(__dirname, "helpers/ship-kit.cjs");
for (const order of [
  ["codex", "claude"],
  ["claude", "codex"],
]) {
  test(`codex/claude coexistence: ${order.join(",")}`, () => {
    const f = fixture();
    try {
      put(f, "AGENTS.md", "user rules\r\n");
      put(f, "CLAUDE.md", "user claude rules");
      put(f, ".agents/skills/user/SKILL.md", "foreign skill");
      function run(target, mode = []) {
        const isolated = projectCliEnv();
        try {
          const r = spawnSync(
            process.execPath,
            [SHIP, f.root, "--target", target, ...(mode.length ? mode : ["--kit", "general"])],
            { encoding: "utf8", env: isolated.env },
          );
          assert.equal(r.status, 0, r.stdout + r.stderr);
        } finally {
          isolated.cleanup();
        }
      }
      for (const name of order) run(name);
      assert.equal(fs.readFileSync(path.join(f.root, "AGENTS.md"), "utf8"), "user rules\r\n");
      const installed = snapshot(f.root);
      for (const name of order) {
        run(name, ["--update"]);
        assert.deepEqual(snapshot(f.root), installed);
      }
      for (const name of ["codex", "claude"]) {
        run(name, ["--uninstall"]);
      }
      assert.equal(
        fs.readFileSync(path.join(f.root, "AGENTS.md"), "utf8"),
        "user rules\r\n",
      );
      assert.equal(
        fs.readFileSync(path.join(f.root, "CLAUDE.md"), "utf8"),
        "user claude rules",
      );
      assert.equal(
        fs.readFileSync(
          path.join(f.root, ".agents/skills/user/SKILL.md"),
          "utf8",
        ),
        "foreign skill",
      );
    } finally {
      cleanup(f);
    }
  });
}
