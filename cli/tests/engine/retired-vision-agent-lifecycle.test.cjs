const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { projectCliEnv } = require("./helpers/project-cli-env.cjs");
const { globalTarget } = require("../../src/kit-engine/global/global-targets");
const { destination } = require("../../src/kit-engine/hosts/shared/host-install-safety");
const { nativeAgentRel, projectAgent } = require("../../src/kit-engine/shared/agent-projection");
const { hashBytes } = require("../../src/kit-engine/core/install-lock");
const CLI = path.resolve(__dirname, "helpers/ship-kit.cjs");
// The general kit once shipped this agent. Old installs still own its lock entry.
const RETIRED = `---
name: z-vision
description: "Analyze local images and video frames and report what is visible with evidence."
---

# Vision analyst

Reports what is visible in local images and video frames.
`;

function fixture(name, global) {
  const sandbox = projectCliEnv();
  const project = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "z-retired-vision-")));
  const target = globalTarget(name, sandbox.env);
  const root = global ? target.rootDir : path.join(project, "." + name);
  const lockFile = global ? destination(target.rootDir, target, target.lock, true) : path.join(root, "zak-lock-z-agent-kit.json");
  const run = (mode = [], expected = 0) => {
    const result = spawnSync(process.execPath, [CLI, ...(global ? ["--global"] : [project]), "--target", name, "--kit", "general", ...mode],
      { cwd: project, env: sandbox.env, encoding: "utf8" });
    assert.equal(result.status, expected, result.stdout + result.stderr);
    return result.stdout + result.stderr;
  };
  const readLock = () => JSON.parse(fs.readFileSync(lockFile, "utf8"));
  // Records the file as the earlier kit version installed it, with the given bytes on disk.
  function seed(onDisk = RETIRED) {
    const lock = readLock();
    const current = Object.keys(lock.files).find(rel => rel.endsWith(nativeAgentRel(name, "agents/z-general-implementer.md")));
    const key = current.replace("z-general-implementer", "z-vision");
    const bytes = text => Buffer.from(projectAgent(text, name));
    lock.files[key] = { hash: hashBytes(bytes(RETIRED)), kit: "general", installedAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" };
    fs.writeFileSync(lockFile, JSON.stringify(lock, null, 2) + "\n");
    const file = path.join(root, nativeAgentRel(name, "agents/z-vision.md"));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, bytes(onDisk));
    return { file, key };
  }
  return { run, seed, readLock, cleanup() { fs.rmSync(project, { recursive: true, force: true }); sandbox.cleanup(); } };
}

for (const name of ["codex", "claude"]) {
  for (const global of [false, true]) {
    const scope = `${name} ${global ? "global" : "project"}`;
    test(`${scope}: update removes an unedited retired vision agent and drops its lock entry`, () => {
      const f = fixture(name, global);
      try {
        f.run();
        const { file, key } = f.seed();
        f.run(["--update"]);
        assert.ok(!fs.existsSync(file), "retired file removed");
        assert.ok(!(key in f.readLock().files), "retired lock entry dropped");
        f.run(["--update"]);
        f.run(["--check"]);
      } finally { f.cleanup(); }
    });

    test(`${scope}: update keeps an edited retired vision agent as a conflict`, () => {
      const f = fixture(name, global);
      try {
        f.run();
        const { file, key } = f.seed(RETIRED + "\nUser-owned instruction.\n");
        const onDisk = fs.readFileSync(file);
        const output = f.run(["--update"], 1);
        assert.match(output, /conflict/i);
        assert.ok(!/unsafe/i.test(output), output);
        assert.deepEqual(fs.readFileSync(file), onDisk, "edited file untouched");
        assert.ok(key in f.readLock().files, "conflict keeps the lock entry");
      } finally { f.cleanup(); }
    });

    test(`${scope}: uninstall of an install that owns the retired vision agent exits 0 and removes it`, () => {
      const f = fixture(name, global);
      try {
        f.run();
        const { file } = f.seed();
        f.run(["--uninstall"]);
        assert.ok(!fs.existsSync(file), "retired file removed");
      } finally { f.cleanup(); }
    });
  }
}
