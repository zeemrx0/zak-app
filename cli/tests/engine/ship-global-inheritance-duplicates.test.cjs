const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const CLI = path.join(__dirname, "helpers/ship-kit.cjs");
const { globalTarget } = require("../../src/kit-engine/global/global-targets");

function invoke(args, cwd, env) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd, env, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
}

for (const name of ["codex", "claude"]) {
  function fixture() {
    const base = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "z-inherit-collision-"));
    const home = path.join(base, "home"), project = path.join(base, "project");
    fs.mkdirSync(home); fs.mkdirSync(project);
    const env = { PATH: process.env.PATH, HOME: home };
    const target = globalTarget(name, env);
    const local = path.join(project, name === "codex" ? ".agents" : "." + name, "skills/z-codebase-memory/SKILL.md");
    return { base, project, env, target, local };
  }

  test(`${name}: unowned inherited-kit copy remains protected even with force`, () => {
    const f = fixture();
    try {
      assert.equal(invoke(["--global", "--target", name, "--kit", "general"], f.project, f.env).status, 0);
      const globalLock = path.join(f.target.rootDir, f.target.lock);
      const before = fs.readFileSync(globalLock);
      fs.mkdirSync(path.dirname(f.local), { recursive: true });
      const foreign = Buffer.from("foreign local copy");
      fs.writeFileSync(f.local, foreign);
      assert.equal(invoke(["--target", name, "--force"], f.project, f.env).status, 1);
      assert.deepEqual(fs.readFileSync(f.local), foreign);
      assert.equal(fs.existsSync(path.join(f.project, "." + name, "zak-lock-z-agent-kit.json")), false);
      assert.deepEqual(fs.readFileSync(globalLock), before);
    } finally { fs.rmSync(f.base, { recursive: true, force: true }); }
  });

  test(`${name}: tracked edited local duplicate blocks inheritance without partial writes`, () => {
    const f = fixture();
    try {
      assert.equal(invoke(["--target", name, "--kit", "general"], f.project, f.env).status, 0);
      fs.appendFileSync(f.local, "user edit");
      assert.equal(invoke(["--global", "--target", name, "--kit", "general"], f.project, f.env).status, 0);
      const localLock = path.join(f.project, "." + name, "zak-lock-z-agent-kit.json");
      const globalLock = path.join(f.target.rootDir, f.target.lock);
      const priorLocal = fs.readFileSync(localLock), priorGlobal = fs.readFileSync(globalLock);
      const edited = fs.readFileSync(f.local);
      assert.equal(invoke(["--target", name, "--kit", "unity", "--update"], f.project, f.env).status, 1);
      assert.deepEqual(fs.readFileSync(f.local), edited);
      assert.deepEqual(fs.readFileSync(localLock), priorLocal);
      assert.deepEqual(fs.readFileSync(globalLock), priorGlobal);
      const unity = path.join(path.dirname(path.dirname(f.local)), "z-unity-code-conventions/SKILL.md");
      assert.equal(fs.existsSync(unity), false);
    } finally { fs.rmSync(f.base, { recursive: true, force: true }); }
  });
}
