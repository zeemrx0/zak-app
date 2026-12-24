const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawnSync } = require("node:child_process");
const { projectCliEnv } = require("./helpers/project-cli-env.cjs");

function run(script, args, cwd) {
  const isolated = projectCliEnv();
  try {
    const r = spawnSync(process.execPath, [script, ...args], {
      cwd, env: isolated.env, encoding: "utf8",
    });
    return { code: r.status, out: r.stdout + r.stderr };
  } finally { isolated.cleanup(); }
}

test("install, check, update and uninstall in a project keep the lock stable", () => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "z-kit-compat-")));
  try {
    const canonical = path.join(__dirname, "helpers/ship-kit.cjs");
    for (const target of ["claude", "codex"]) {
      const repo = path.join(tmp, "consumer " + target);
      fs.mkdirSync(repo);
      const args = [repo, "--target", target, "--kit", "supercent,luna"];
      const installed = run(canonical, args, tmp);
      assert.equal(installed.code, 0, installed.out);
      const lockPath = path.join(repo, "." + target, "zak-lock-z-agent-kit.json");
      const first = fs.readFileSync(lockPath);
      const checked = run(canonical, [...args, "--check"], tmp);
      assert.equal(checked.code, 0, checked.out);
      assert.equal(run(canonical, [...args, "--update"], tmp).code, 0);
      assert.deepEqual(fs.readFileSync(lockPath), first);
      assert.equal(run(canonical, [...args, "--check"], tmp).code, 0);
      assert.equal(
        run(canonical, [repo, "--target", target, "--uninstall"], tmp).code,
        0,
      );
      assert.ok(!fs.existsSync(lockPath));
    }
    assert.equal(run(canonical, ["--target", "invalid"], tmp).code, 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
