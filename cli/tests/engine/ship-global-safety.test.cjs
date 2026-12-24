const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { globalTarget } = require("../../src/kit-engine/global/global-targets");
const { snapshot } = require("./helpers/host-sandbox.cjs");
const SHIP = path.resolve(__dirname, "helpers/ship-kit.cjs");
function fixture(name) {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "z-global-safe-")));
  const home = path.join(tmp, "home"), cwd = path.join(tmp, "unity-project");
  fs.mkdirSync(home); fs.mkdirSync(path.join(cwd, "ProjectSettings"), { recursive: true });
  fs.writeFileSync(path.join(cwd, "ProjectSettings/ProjectVersion.txt"), "m_EditorVersion: 2022.3.0f1\n");
  const env = { PATH: process.env.PATH, HOME: home, TMPDIR: tmp };
  const target = globalTarget(name, env);
  const run = (...args) => spawnSync(process.execPath, [SHIP, "--global", "--target", name, "--kit", "general", ...args], { cwd, env, encoding: "utf8" });
  return { tmp, home, cwd, target, run, cleanup: () => fs.rmSync(tmp, { recursive: true, force: true }) };
}
test("global CLI ignores cwd kits and rejects repository/foreign-lock ownership without mutation", () => {
  for (const name of ["codex", "claude"]) {
    const f = fixture(name);
    try {
      let r = f.run(); assert.equal(r.status, 0, r.stdout + r.stderr);
      const lockPath = path.join(f.target.rootDir, f.target.lock);
      const lock = JSON.parse(fs.readFileSync(lockPath));
      assert.deepEqual(lock.kits, ["general"]);
      const installed = snapshot(f.tmp);
      r = f.run(f.cwd); assert.equal(r.status, 1); assert.deepEqual(snapshot(f.tmp), installed);
      lock.scope = "repository"; fs.writeFileSync(lockPath, JSON.stringify(lock));
      const forged = snapshot(f.tmp);
      r = f.run("--uninstall", "--force"); assert.equal(r.status, 1);
      assert.deepEqual(snapshot(f.tmp), forged);
    } finally { f.cleanup(); }
  }
});
test("global CLI refuses a symlinked skill root before startup or lock mutation", () => {
  for (const name of ["codex", "claude"]) {
    const f = fixture(name);
    try {
      const outside = path.join(f.tmp, "outside"); fs.mkdirSync(outside);
      fs.writeFileSync(path.join(outside, "personal.txt"), "foreign bytes");
      fs.mkdirSync(path.dirname(f.target.skillsRoot), { recursive: true });
      fs.symlinkSync(outside, f.target.skillsRoot);
      const before = snapshot(f.tmp), link = fs.readlinkSync(f.target.skillsRoot);
      const r = f.run("--force"); assert.equal(r.status, 1); assert.match(r.stderr, /unsafe target root/);
      assert.deepEqual(snapshot(f.tmp), before); assert.equal(fs.readlinkSync(f.target.skillsRoot), link);
    } finally { f.cleanup(); }
  }
});
