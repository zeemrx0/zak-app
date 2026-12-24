const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { projectCliEnv } = require("./helpers/project-cli-env.cjs");
const { snapshot } = require("./helpers/host-sandbox.cjs");
const SHIP = path.resolve(__dirname, "helpers/ship-kit.cjs");
function run(root, target, flags = []) {
  const isolated = projectCliEnv();
  try {
    const result = spawnSync(process.execPath, [SHIP, root, "--target", target, ...flags], { encoding: "utf8", env: isolated.env });
    if (result.error) throw result.error;
    return { code: result.status, output: result.stdout + result.stderr };
  } finally {
    isolated.cleanup();
  }
}
function put(root, rel, bytes) {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
}
for (const target of ["codex", "claude"]) {
  test(`${target}: legacy ownership cannot be adopted, even by force`, () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "z-cutover-")));
    const lockRel = `.${target}/zak-lock-z-agent-kit.json`;
    const legacyRel = `.${target}/aku-lock.json`;
    const skills = target === "codex" ? ".agents/skills" : `.${target}/skills`;
    const foreign = `${skills}/aku-example/SKILL.md`;
    try {
      put(root, foreign, "foreign bytes\n");
      if (target === "codex") put(root, "AGENTS.md", "User startup instructions\n");
      put(root, legacyRel, JSON.stringify({ kit: "agent-kit-unity", lockVersion: 1, files: {} }));
      const legacy = snapshot(root);
      for (const flags of [["--update", "--force"], ["--uninstall", "--force"], ["--check"], ["--dry-run"]]) {
        const result = run(root, target, flags);
        assert.equal(result.code, 1, result.output);
        assert.match(result.output, /trusted original installer/);
        assert.deepEqual(snapshot(root), legacy);
      }
      fs.unlinkSync(path.join(root, legacyRel));
      const initial = snapshot(root);
      const installed = run(root, target, ["--kit", "general"]);
      assert.equal(installed.code, 0, installed.output);
      const lockBytes = fs.readFileSync(path.join(root, lockRel));
      const lock = JSON.parse(lockBytes);
      assert.equal(lock.source, "z-agent-kit");
      assert.equal(lock.lockVersion, 3);
      assert.deepEqual(lock.kits, ["general"]);
      assert.deepEqual(Object.keys(lock.files).filter(rel => rel.endsWith("/SKILL.md")), [
        `${skills}/z-codebase-memory/SKILL.md`,
        `${skills}/z-karphathy-answer/SKILL.md`,
        `${skills}/z-ste/SKILL.md`,
        `${skills}/z-vanishing-point-calibration/SKILL.md`,
      ]);
      assert.equal(fs.readFileSync(path.join(root, foreign), "utf8"), "foreign bytes\n");
      for (const bad of [
        { ...lock, source: "agent-kit-unity" },
        { ...lock, files: { ...lock.files, [`.${target}/settings.json`]: Object.values(lock.files)[0] } },
      ]) {
        put(root, lockRel, JSON.stringify(bad));
        const before = snapshot(root);
        for (const mode of ["--update", "--uninstall", "--check"]) {
          const refused = run(root, target, [mode, "--force"]);
          assert.equal(refused.code, 1, refused.output);
          assert.deepEqual(snapshot(root), before);
        }
      }
      put(root, lockRel, lockBytes);
      const removed = run(root, target, ["--uninstall"]);
      assert.equal(removed.code, 0, removed.output);
      const left = snapshot(root);
      if (target === "codex") {
        const { ".codex/hooks.json": residue, ...rest } = left;
        assert.deepEqual(JSON.parse(Buffer.from(residue, "base64")), { hooks: { SessionStart: [], SubagentStart: [] } }, "the kit-created hooks.json stays without handlers");
        assert.deepEqual(rest, initial);
      } else assert.deepEqual(left, initial);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
}

test("explicit domain kits install independently and nothing is detected", () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "z-kit-cutover-")));
  try {
    for (const kit of ["supercent", "luna"]) {
      const installed = run(root, "claude", ["--kit", kit]);
      assert.equal(installed.code, 0, installed.output);
      const lock = JSON.parse(fs.readFileSync(path.join(root, ".claude/zak-lock-z-agent-kit.json")));
      assert.deepEqual(lock.kits, [kit]);
      assert.equal(lock.files[".claude/skills/z-unity-code-conventions/SKILL.md"], undefined);
      assert.equal(run(root, "claude", ["--uninstall"]).code, 0);
    }
    put(root, "Assets/Supercent/marker", "unity project marker");
    put(root, "ProjectSettings/ProjectVersion.txt", "m_EditorVersion: 2022.3\n");
    const before = snapshot(root);
    const none = run(root, "claude");
    assert.equal(none.code, 1, none.output);
    assert.match(none.output, /no kits selected; pass --kit/);
    assert.deepEqual(snapshot(root), before);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
