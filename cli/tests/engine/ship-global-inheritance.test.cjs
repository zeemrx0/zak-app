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
function setup(name) {
  const base = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "z-inheritance-"));
  const home = path.join(base, "home"), project = path.join(base, "project");
  fs.mkdirSync(home); fs.mkdirSync(project);
  const env = { ...process.env, HOME: home, CODEX_HOME: path.join(home, ".codex"), CLAUDE_CONFIG_DIR: path.join(home, ".claude") };
  const target = globalTarget(name, env);
  const installed = invoke(["--global", "--target", name, "--kit", "general"], project, env);
  assert.equal(installed.status, 0, installed.stderr);
  return { base, home, project, env, target };
}
function lock(ctx) {
  return path.join(ctx.target.rootDir, ctx.target.lock);
}
function manifest(ctx) {
  return JSON.parse(fs.readFileSync(lock(ctx), "utf8"));
}
function runProject(ctx, mode = "--dry-run") {
  return invoke(["--target", ctx.target.name, "--kit", "general", mode, "--json"], ctx.project, ctx.env);
}
function remove(ctx) { fs.rmSync(ctx.base, { recursive: true, force: true }); }

test("project dry-run inherits default global general once across both targets", () => {
  for (const name of ["codex", "claude"]) {
    const ctx = setup(name);
    try {
      assert.deepEqual(manifest(ctx).kits, ["general"]);
      const before = fs.readdirSync(ctx.project);
      for (let i = 0; i < 2; i++) {
        const result = runProject(ctx);
        assert.equal(result.status, 0, result.stderr);
        const output = JSON.parse(result.stdout);
        assert.deepEqual(output.inherited, ["general"]);
        assert.deepEqual(output.local, []);
        assert.deepEqual(fs.readdirSync(ctx.project), before);
      }
    } finally { remove(ctx); }
  }
});

 test("global removal falls back locally across both targets without recreating global state", () => {
   for (const name of ["codex", "claude"]) {
     const ctx = setup(name);
     try {
       const removed = invoke(["--global", "--target", name, "--uninstall"], ctx.project, ctx.env);
       assert.equal(removed.status, 0, removed.stderr);
       const result = runProject(ctx);
       assert.equal(result.status, 0, result.stderr);
       assert.deepEqual(JSON.parse(result.stdout).inherited, []);
       assert.deepEqual(JSON.parse(result.stdout).local, ["general"]);
       assert.equal(fs.existsSync(lock(ctx)), false);
     } finally { remove(ctx); }
   }
 });

test("edited claimed global general blocks project writes; removal restores local fallback", () => {
  const ctx = setup("claude");
  try {
    const rel = Object.keys(manifest(ctx).files).find((key) => key.includes("z-decision-and-delegation"));
    const claimed = path.join(ctx.target.rootDir, rel);
    fs.appendFileSync(claimed, "\nUSER CHANGE\n");
    const before = fs.readdirSync(ctx.project);
    const blocked = invoke(["--target", "claude", "--kit", "general", "--json"], ctx.project, ctx.env);
    assert.notEqual(blocked.status, 0);
    assert.deepEqual(fs.readdirSync(ctx.project), before);
    assert.match(fs.readFileSync(claimed, "utf8"), /USER CHANGE/);
    const uninstall = invoke(["--global", "--target", "claude", "--uninstall"], ctx.project, ctx.env);
    assert.equal(uninstall.status, 2, uninstall.stderr || uninstall.stdout);
    const retainedBefore = fs.readdirSync(ctx.project);
    const stillClaimed = runProject(ctx, "--update");
    assert.notEqual(stillClaimed.status, 0);
    assert.deepEqual(fs.readdirSync(ctx.project), retainedBefore);
    fs.rmSync(claimed);
    const completedRemoval = invoke(["--global", "--target", "claude", "--uninstall"], ctx.project, ctx.env);
    assert.equal(completedRemoval.status, 0, completedRemoval.stderr);
    const fallback = runProject(ctx);
    assert.equal(fallback.status, 0, fallback.stderr);
    assert.deepEqual(JSON.parse(fallback.stdout).local, ["general"]);
  } finally { remove(ctx); }
});

test("guidance tampering and symlinked global locks fail before project writes", () => {
  for (const name of ["codex", "claude"]) {
    const ctx = setup(name);
    try {
      const startup = path.join(ctx.target.rootDir, name === "claude" ? "rules/z-decision-and-delegation.md" : "z-hooks/context/z-agent-kit.md");
      fs.writeFileSync(startup, "USER STARTUP EDIT\n");
      const before = fs.readdirSync(ctx.project);
      const blocked = invoke(["--target", name, "--kit", "general"], ctx.project, ctx.env);
      assert.notEqual(blocked.status, 0);
      assert.deepEqual(fs.readdirSync(ctx.project), before);
      assert.match(fs.readFileSync(startup, "utf8"), /USER STARTUP EDIT/);
    } finally { remove(ctx); }
  }
  const ctx = setup("claude");
  try {
    const original = fs.readFileSync(lock(ctx));
    const external = path.join(ctx.base, "foreign-lock.json");
    fs.writeFileSync(external, original);
    fs.unlinkSync(lock(ctx)); fs.symlinkSync(external, lock(ctx));
    const before = fs.readdirSync(ctx.project);
    const result = invoke(["--target", "claude", "--kit", "general"], ctx.project, ctx.env);
    assert.notEqual(result.status, 0);
    assert.deepEqual(fs.readdirSync(ctx.project), before);
    assert.equal(fs.readFileSync(external, "utf8"), original.toString());
  } finally { remove(ctx); }
});

test("matching global payload remains inheritable when its package version differs", () => {
  const ctx = setup("claude");
  try {
    const data = manifest(ctx); data.kitVersion = "0.0.1";
    fs.writeFileSync(lock(ctx), JSON.stringify(data));
    const result = runProject(ctx);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout).inherited, ["general"]);
  } finally { remove(ctx); }
});

test("source compatibility rejects forged matching ownership hashes across all hosts", () => {
  const { hashBytes } = require("../../src/kit-engine/core/install-lock");
  const { destination } = require("../../src/kit-engine/hosts/shared/host-install-safety");
  for (const name of ["codex", "claude"]) {
    const ctx = setup(name);
    try {
      const data = manifest(ctx), rel = "skills/z-codebase-memory/SKILL.md";
      const file = destination(ctx.target.rootDir, ctx.target, rel);
      const counterfeit = Buffer.from("counterfeit guidance");
      fs.writeFileSync(file, counterfeit);
      data.files[rel].hash = hashBytes(counterfeit);
      fs.writeFileSync(lock(ctx), JSON.stringify(data));
      const before = fs.readFileSync(lock(ctx));
      assert.equal(runProject(ctx, "--update").status, 1);
      assert.equal(runProject(ctx, "--check").status, 2);
      assert.deepEqual(fs.readdirSync(ctx.project), []);
      assert.deepEqual(fs.readFileSync(file), counterfeit);
      assert.deepEqual(fs.readFileSync(lock(ctx)), before);
    } finally { remove(ctx); }
  }
});

test("deleted claimed global payload blocks instead of silently duplicating its kit", () => {
  const { destination } = require("../../src/kit-engine/hosts/shared/host-install-safety");
  for (const name of ["codex", "claude"]) {
    const ctx = setup(name);
    try {
      const file = destination(ctx.target.rootDir, ctx.target, "skills/z-codebase-memory/SKILL.md");
      fs.unlinkSync(file);
      const before = fs.readFileSync(lock(ctx));
      assert.equal(runProject(ctx, "--update").status, 1);
      const preview = runProject(ctx);
      assert.equal(preview.status, 0);
      assert.equal(JSON.parse(preview.stdout).status, "blocked; no files changed");
      assert.deepEqual(fs.readdirSync(ctx.project), []);
      assert.deepEqual(fs.readFileSync(lock(ctx)), before);
      assert.equal(fs.existsSync(file), false);
    } finally { remove(ctx); }
  }
});

test("unrelated global domain drift does not prevent general-only reuse", () => {
  for (const name of ["codex", "claude"]) {
    const ctx = setup(name);
    try {
      assert.equal(invoke(["--global", "--target", name, "--kit", "general,unity", "--update"], ctx.project, ctx.env).status, 0);
      const file = path.join(ctx.target.skillsRoot, "z-unity-code-conventions/SKILL.md");
      fs.appendFileSync(file, "unrelated user edit");
      const bytes = fs.readFileSync(file), before = fs.readFileSync(lock(ctx));
      const result = runProject(ctx, "--update");
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(JSON.parse(result.stdout).inherited, ["general"]);
      assert.deepEqual(JSON.parse(result.stdout).local, []);
      assert.deepEqual(fs.readFileSync(lock(ctx)), before);
      assert.deepEqual(fs.readFileSync(file), bytes);
    } finally { remove(ctx); }
  }
});
