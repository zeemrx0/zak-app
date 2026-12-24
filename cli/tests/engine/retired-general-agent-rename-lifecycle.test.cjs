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
// The general kit once shipped these agents under their short ids. Old installs still own their lock entries.
const RENAMED = [
  { old: "z-implementer", current: "z-general-implementer" },
  { old: "z-reviewer", current: "z-general-reviewer" },
];
const retiredText = id => `---
name: ${id}
description: "Formerly shipped general agent."
---

# ${id}

Original instructions.
`;

function fixture(name, global) {
  const box = projectCliEnv();
  const project = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "z-retired-general-")));
  const target = globalTarget(name, box.env);
  const root = global ? target.rootDir : path.join(project, "." + name);
  const lockFile = global ? destination(target.rootDir, target, target.lock, true) : path.join(root, "zak-lock-z-agent-kit.json");
  const run = (mode = [], expected = 0) => {
    const result = spawnSync(process.execPath, [CLI, ...(global ? ["--global"] : [project]), "--target", name, "--kit", "general", ...mode],
      { cwd: project, env: box.env, encoding: "utf8" });
    assert.equal(result.status, expected, result.stdout + result.stderr);
    return result.stdout + result.stderr;
  };
  const readLock = () => JSON.parse(fs.readFileSync(lockFile, "utf8"));
  // Records the agent as the earlier kit version installed it, with the given bytes on disk.
  function seed({ old, current }, extra = "") {
    const lock = readLock();
    const currentKey = Object.keys(lock.files).find(rel => rel.endsWith(nativeAgentRel(name, `agents/${current}.md`)));
    const key = currentKey.replace(current, old);
    const bytes = text => Buffer.from(projectAgent(text, name));
    lock.files[key] = { hash: hashBytes(bytes(retiredText(old))), kit: "general", installedAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" };
    fs.writeFileSync(lockFile, JSON.stringify(lock, null, 2) + "\n");
    const file = path.join(root, nativeAgentRel(name, `agents/${old}.md`));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, bytes(retiredText(old) + extra));
    return { file, key, installed: path.join(root, nativeAgentRel(name, `agents/${current}.md`)) };
  }
  return { run, seed, readLock, cleanup() { fs.rmSync(project, { recursive: true, force: true }); box.cleanup(); } };
}

for (const name of ["codex", "claude"]) {
  for (const global of [false, true]) {
    for (const ids of RENAMED) {
      const scope = `${name} ${global ? "global" : "project"} ${ids.old}`;
      test(`${scope}: update removes the unedited old agent, drops its lock entry and keeps the renamed one`, () => {
        const f = fixture(name, global);
        try {
          f.run();
          const { file, key, installed } = f.seed(ids);
          f.run(["--update"]);
          assert.ok(!fs.existsSync(file), "old file removed");
          assert.ok(!(key in f.readLock().files), "old lock entry dropped");
          assert.ok(fs.existsSync(installed), "renamed agent installed");
          f.run(["--update"]);
          f.run(["--check"]);
        } finally { f.cleanup(); }
      });

      test(`${scope}: update keeps an edited old agent as a conflict`, () => {
        const f = fixture(name, global);
        try {
          f.run();
          const { file, key } = f.seed(ids, "\nUser-owned instruction.\n");
          const onDisk = fs.readFileSync(file);
          const output = f.run(["--update"], 1);
          assert.match(output, /conflict/i);
          assert.ok(!/unsafe/i.test(output), output);
          assert.deepEqual(fs.readFileSync(file), onDisk, "edited file untouched");
          assert.ok(key in f.readLock().files, "conflict keeps the lock entry");
        } finally { f.cleanup(); }
      });

      test(`${scope}: uninstall of an install that owns the old agent exits 0 and removes it`, () => {
        const f = fixture(name, global);
        try {
          f.run();
          const { file } = f.seed(ids);
          f.run(["--uninstall"]);
          assert.ok(!fs.existsSync(file), "old file removed");
        } finally { f.cleanup(); }
      });
    }
  }
}
