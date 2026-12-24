const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { sandbox, ship, cleanup, SHIP } = require("./helpers/ship-sandbox.cjs");
const { projectCliEnv } = require("./helpers/project-cli-env.cjs");
const SOURCE = "z-agent-kit";

const lockOf = (project, host) =>
  path.join(project, host === "claude" ? ".claude" : ".codex", `zak-lock-${SOURCE}.json`);

for (const host of ["claude", "codex"]) {
  test(`${host}: project lock is named for the source and records v3 fields`, () => {
    const project = sandbox();
    try {
      const result = ship(project, ["--target", host, "--kit", "general,unity"]);
      assert.equal(result.code, 0, result.out);
      const lock = JSON.parse(fs.readFileSync(lockOf(project, host), "utf8"));
      assert.equal(lock.lockVersion, 3);
      assert.equal(lock.source, SOURCE);
      assert.equal(lock.target, host);
      assert.equal(lock.scope, "repository");
      assert.deepEqual(lock.kits, ["general", "unity"]);
      assert.equal("kit" in lock, false);
      assert.equal("tiers" in lock, false);
      const entries = Object.values(lock.files);
      assert.ok(entries.length > 0);
      assert.ok(entries.every((entry) => /^[a-z][a-z0-9-]*$/.test(entry.kit)));
      assert.ok(entries.every((entry) => !("tier" in entry)));
    } finally { cleanup(project); }
  });
}

test("global lock is named for the source and the codex hook context file carries it", () => {
  const project = sandbox();
  const isolated = projectCliEnv();
  try {
    const run = spawnSync("node", [SHIP, "--global", "--target", "codex", "--kit", "general"], {
      encoding: "utf8", cwd: os.tmpdir(), env: isolated.env,
    });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    const home = isolated.env.HOME;
    const lockFile = path.join(home, ".codex", `zak-lock-${SOURCE}.json`);
    const lock = JSON.parse(fs.readFileSync(lockFile, "utf8"));
    assert.equal(lock.lockVersion, 3);
    assert.equal(lock.source, SOURCE);
    assert.equal(lock.scope, "user");
    assert.equal(lock.hooks.context, true);
    assert.ok(fs.existsSync(path.join(home, ".codex", `z-hooks/context/${SOURCE}.md`)));
    assert.equal(fs.existsSync(path.join(home, ".codex", "AGENTS.md")), false);
  } finally { isolated.cleanup(); cleanup(project); }
});

test("codex project hook context file carries the source", () => {
  const project = sandbox();
  try {
    assert.equal(ship(project, ["--target", "codex", "--kit", "general"]).code, 0);
    assert.ok(fs.existsSync(path.join(project, `.codex/z-hooks/context/${SOURCE}.md`)));
    assert.equal(fs.existsSync(path.join(project, "AGENTS.md")), false);
  } finally { cleanup(project); }
});
