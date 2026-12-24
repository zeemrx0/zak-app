const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { projectCliEnv } = require("./helpers/project-cli-env.cjs");
const { globalTarget } = require("../../src/kit-engine/global/global-targets");
const { destination } = require("../../src/kit-engine/hosts/shared/host-install-safety");
const { ownsFile, hostTarget } = require("../../src/kit-engine/hosts/shared/host-targets");
const { nativeAgentRel, projectAgent } = require("../../src/kit-engine/shared/agent-projection");
const { hashBytes } = require("../../src/kit-engine/core/install-lock");
const CLI = path.resolve(__dirname, "helpers/ship-kit.cjs");
const RETIRED_AGENT = `---
name: z-default
description: "Default fallback agent for user-configured model and reasoning effort. Not a specialist or a task-assignment target."
---

# Default fallback agent

Provides the user-configured default model and reasoning effort when no more
specific approved selection exists.
`;

function fixture(name, global) {
  const isolated = projectCliEnv();
  const project = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "z-worker-")));
  const target = globalTarget(name, isolated.env);
  const root = global ? target.rootDir : path.join(project, "." + name);
  const lockFile = global ? destination(target.rootDir, target, target.lock, true) : path.join(root, "zak-lock-z-agent-kit.json");
  const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
  const run = (mode = [], expected = 0) => {
    const result = spawnSync(process.execPath, [CLI, ...(global ? ["--global"] : [project]), "--target", name, "--kit", "general", ...mode], { cwd: project, env: isolated.env, encoding: "utf8" });
    assert.equal(result.status, expected, result.stdout + result.stderr);
    return result.stdout + result.stderr;
  };
  const readLock = () => JSON.parse(fs.readFileSync(lockFile, "utf8"));
  // Records a z-default file as an earlier kit version would have installed it.
  function seedRetired(onDisk = RETIRED_AGENT) {
    const lock = readLock();
    const current = Object.keys(lock.files).find(rel => rel.endsWith(nativeAgentRel(name, "agents/z-general-implementer.md")));
    const key = current.replace("z-general-implementer", "z-default");
    const shipped = Buffer.from(name === "codex" ? projectAgent(RETIRED_AGENT, name) : RETIRED_AGENT);
    const disk = Buffer.from(name === "codex" ? projectAgent(onDisk, name) : onDisk);
    lock.files[key] = { hash: hashBytes(shipped), kit: "general", installedAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" };
    fs.writeFileSync(lockFile, JSON.stringify(lock, null, 2) + "\n");
    const file = path.join(root, nativeAgentRel(name, "agents/z-default.md"));
    put(file, disk);
    return { file, key };
  }
  return {
    root, put, run, readLock, seedRetired, isolated,
    agent: path.join(root, nativeAgentRel(name, "agents/z-general-implementer.md")),
    foreign: path.join(root, "agents/default.md"),
    config: path.join(root, name === "codex" ? "config.toml" : "settings.json"),
    cleanup() { fs.rmSync(project, { recursive: true, force: true }); isolated.cleanup(); },
  };
}

for (const name of ["codex", "claude"]) {
  for (const global of [false, true]) {
    const scope = global ? "global" : "project";
    test(`${name} ${scope} preserves configured workers and foreign agents`, () => {
      const f = fixture(name, global);
      try {
        f.put(f.foreign, "user-owned default agent\n");
        f.put(f.config, name === "codex" ? '[agents]\nmodel = "user-choice"\nmodel_reasoning_effort = "high"\n' : '{"userConfiguredWorker":true}\n');
        const configBytes = fs.readFileSync(f.config);
        f.run();
        const original = fs.readFileSync(f.agent);
        assert.match(original.toString(), /z-general-implementer/);
        f.run(["--update"]);
        assert.deepEqual(fs.readFileSync(f.agent), original);
        const edited = Buffer.concat([original, Buffer.from("\nUser-owned worker instruction.\n")]);
        fs.writeFileSync(f.agent, edited);
        f.run(["--update"], 1);
        assert.deepEqual(fs.readFileSync(f.agent), edited);
        f.run(["--uninstall"], 2);
        assert.deepEqual(fs.readFileSync(f.agent), edited);
        assert.equal(fs.readFileSync(f.foreign, "utf8"), "user-owned default agent\n");
        assert.deepEqual(fs.readFileSync(f.config), configBytes);
      } finally { f.cleanup(); }
    });

    test(`${name} ${scope} update removes an unedited retired default agent`, () => {
      const f = fixture(name, global);
      try {
        f.put(f.foreign, "user-owned default agent\n");
        f.run();
        const { file, key } = f.seedRetired();
        const implementer = fs.readFileSync(f.agent);
        f.run(["--update"]);
        assert.ok(!fs.existsSync(file), "retired file removed");
        assert.ok(!(key in f.readLock().files), "retired lock entry dropped");
        assert.deepEqual(fs.readFileSync(f.agent), implementer);
        assert.equal(fs.readFileSync(f.foreign, "utf8"), "user-owned default agent\n");
        f.run(["--update"]);
      } finally { f.cleanup(); }
    });

    test(`${name} ${scope} update keeps an edited retired default agent as a conflict`, () => {
      const f = fixture(name, global);
      try {
        f.put(f.foreign, "user-owned default agent\n");
        f.run();
        const edited = RETIRED_AGENT + "\nUser-owned worker instruction.\n";
        const { file, key } = f.seedRetired(edited);
        const onDisk = fs.readFileSync(file);
        const output = f.run(["--update"], 1);
        assert.match(output, /conflict/i);
        assert.ok(!/unsafe/i.test(output), output);
        assert.deepEqual(fs.readFileSync(file), onDisk, "edited file untouched");
        assert.ok(key in f.readLock().files, "conflict keeps the lock entry");
        assert.equal(fs.readFileSync(f.foreign, "utf8"), "user-owned default agent\n");
      } finally { f.cleanup(); }
    });
  }
}
test("native ownership is a safe path in an owned folder, never a config or traversal path", () => {
  for (const name of ["codex", "claude"]) {
    const extension = name === "codex" ? "toml" : "md";
    for (const target of [globalTarget(name, { HOME: "/tmp/z-worker-ownership-home" }), hostTarget(name)]) {
      const agents = target.agents || "agents";
      assert.equal(ownsFile(target, `${agents}/default.${extension}`), true, `${name}: ${agents}`);
      for (const rel of [`${agents}/notes.txt`, `${agents}/.hidden.${extension}`, `${agents}/two words.${extension}`,
        `${agents}/../settings.json`, "config.toml", `${target.root || "."}/config.toml`])
        assert.equal(ownsFile(target, rel), false, `${name}: ${rel}`);
    }
  }
});
