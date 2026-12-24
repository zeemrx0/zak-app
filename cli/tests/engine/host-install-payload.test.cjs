const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const os = require("os");
const { computePayload } = require("../../src/kit-engine/core/install-payload");
const { projectHostPayload } = require("../../src/kit-engine/hosts/shared/host-install-payload");
const { hashBytes } = require("../../src/kit-engine/core/install-lock");
const { ownsFile } = require("../../src/kit-engine/hosts/shared/host-targets");
const { inheritedRule } = require("../../src/kit-engine/shared/inherited-guidance");
const KIT = path.join(__dirname, "fixtures/kits");
for (const name of ["codex", "claude"]) {
  for (const kits of [["general"], ["unity"], ["general", "unity"], ["general", "unity", "supercent"], ["general", "unity", "luna"]]) {
    test(`${name} native projection: ${kits.join(",") || "base"}`, () => {
      const source = computePayload(KIT, kits);
      const { target, files } = projectHostPayload(source, name);
      const count = Object.keys(source).filter((p) =>
        p.endsWith("/SKILL.md"),
      ).length;
      assert.equal(
        Object.keys(files).filter((p) => p.endsWith("/SKILL.md")).length,
        count,
      );
      for (const [rel, meta] of Object.entries(files)) {
        assert.ok(ownsFile(target, rel), rel);
        assert.equal(hashBytes(meta.content), meta.hash);
        if (!rel.endsWith(".md")) continue;
        const body = meta.content.toString();
        assert.doesNotMatch(
          body,
          /(?:skill|rule):\/\/|\/skill:/,
        );
        for (const m of body.matchAll(
          /\.(?:agents|codex|claude)\/(?:skills|z-rules|rules)\/[\w/.-]+\.md/g,
        ))
          assert.ok(files[m[0]], `${rel}: unresolved ${m[0]}`);
        if (/^\.(?:codex|claude)\/(?:z-)?rules\//.test(rel))
          assert.doesNotMatch(body, /alwaysApply:|globs:|description:/);
      }
      assert.ok(!files[`${target.root}/settings.json`]);
    });
  }
}
test("native projection preserves non-Markdown bytes and turns unknown references into text", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "z-host-bytes-"));
  try {
    const source = computePayload(KIT, ["general"]);
    const srcAbs = path.join(tmp, "bytes");
    const bytes = Buffer.from([0, 255, 128, 13, 10]);
    fs.writeFileSync(srcAbs, bytes);
    source["skills/z-codebase-memory/example.bin"] = { srcAbs };
    for (const name of ["codex", "claude"]) {
      const { target, files } = projectHostPayload(source, name);
      assert.deepEqual(
        files[`${target.skills}/z-codebase-memory/example.bin`].content,
        bytes,
      );
    }
    fs.writeFileSync(srcAbs, "skill://z-not-installed");
    source["skills/z-codebase-memory/broken.md"] = { srcAbs };
    const { target: codex, files: projected } = projectHostPayload(source, "codex");
    assert.equal(projected[`${codex.skills}/z-codebase-memory/broken.md`].content.toString(),
      "z-not-installed (only available when its kit is installed)");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
test("Claude rules are native files: always-on bodies bare, globbed rules scoped by paths", () => {
  const source = computePayload(KIT, ["general", "unity", "luna"]);
  const { target, files, hooks } = projectHostPayload(source, "claude");
  assert.equal(hooks, false);
  assert.equal(target.rules, ".claude/rules");
  assert.deepEqual(Object.keys(files).filter((rel) => !/^\.claude\/(?:skills|agents)\//.test(rel)).sort(),
    Object.keys(source).filter((rel) => rel.startsWith("rules/")).map((rel) => `.claude/${rel}`).sort());
  const rule = (name) => files[`.claude/rules/${name}.md`].content.toString("utf8");
  assert.ok(rule("z-unity-core").startsWith("# Unity Core\n"));
  assert.ok(rule("z-decision-and-delegation").startsWith("# Decision-Making and Delegation\n"));
  assert.ok(rule("z-unity-code-conventions").startsWith('---\npaths:\n  - "**/*.cs"\n---\n\n# Unity Code Conventions\n'));
  assert.match(rule("z-luna"), /^---\npaths:\n(?: {2}- "[^"\n]+"\n){6}---\n\n# Luna\n/);
  assert.match(rule("z-unity-core"), /`\.claude\/rules\/z-unity-code-conventions\.md`/);
  assert.ok(!Object.values(files).some(({ content }) => content.includes("# zAgentKit")));
});
test("a rule without alwaysApply, globs or paths is always on in Claude", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "z-claude-rule-"));
  try {
    const source = computePayload(KIT, ["general"]);
    const srcAbs = path.join(tmp, "z-on-demand.md");
    fs.writeFileSync(srcAbs, '---\ndescription: "on demand"\n---\n# On demand\n');
    source["rules/z-on-demand.md"] = { srcAbs, kit: "general" };
    assert.equal(projectHostPayload(source, "claude").files[".claude/rules/z-on-demand.md"].content.toString(), "# On demand");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
const contextOf = ({ files }) => files[".codex/z-hooks/context/z-agent-kit.md"].content.toString("utf8");
test("Unity convention rules follow their globs: conditional pointers in the Codex hook context and inherited", () => {
  const source = computePayload(KIT, ["general", "unity"]);
  const payload = projectHostPayload(source, "codex");
  const { target, files } = payload;
  const text = contextOf(payload);
  for (const name of ["z-unity-code-conventions", "z-unity-asset-conventions"]) {
    const dest = `${target.rules}/${name}.md`;
    assert.ok(text.includes(`Before that task, read and apply ${dest}.`), `${name}: no conditional pointer`);
    assert.ok(!text.includes(`Always apply ${dest}`), `${name}: forced always on`);
    assert.ok(!text.includes(files[dest].content.toString("utf8")), `${name}: body inlined`);
    const rel = `rules/${name}.md`;
    assert.match(inheritedRule(rel, source[rel], `/abs/${name}.md`), /^Before the task described by this rulebook, read and apply the inherited unity rule "\/abs\//);
  }
});
test("alwaysApply rules are strong pointers with their description and no rule body is inlined", () => {
  const source = computePayload(KIT, ["general"]);
  const payload = projectHostPayload(source, "codex");
  const text = contextOf(payload);
  const dest = ".codex/z-rules/z-karpathy-coding.md";
  assert.match(text, new RegExp(`^.+\\nAlways apply ${dest.replaceAll(".", "\\.")}: read it at session start, before your first task\\.$`, "m"));
  for (const rel of Object.keys(payload.files).filter((rel) => rel.startsWith(".codex/z-rules/")))
    assert.ok(!text.includes(payload.files[rel].content.toString("utf8").slice(0, 400)), `${rel}: body inlined`);
});
test("a project install that inherits an alwaysApply rule from the global install gets the same session-start pointer as a local one", () => {
  const source = computePayload(KIT, ["general"]);
  const absolute = "/home/me/.codex/z-rules/z-karpathy-coding.md";
  const text = contextOf(projectHostPayload(source, "codex", { "rules/z-karpathy-coding.md": absolute }));
  assert.ok(text.includes(`Always apply ${absolute}: read it at session start, before your first task.`), text);
  assert.ok(!text.includes("Before any relevant work"));
  assert.doesNotMatch(text, /^Always apply \.codex\/z-rules\/z-karpathy-coding/m, "no local copy is claimed");
});
test("Supercent rule is path-scoped for Claude and only a lazy pointer in the Codex hook context", () => {
  const source = computePayload(KIT, ["general", "unity", "supercent"]);
  const claude = projectHostPayload(source, "claude").files[".claude/rules/z-supercent.md"].content.toString("utf8");
  assert.ok(claude.startsWith('---\npaths:\n  - "**/Assets/Supercent/**"\n---\n\n# Supercent\n'));
  const payload = projectHostPayload(source, "codex");
  const text = contextOf(payload);
  assert.ok(text.includes(`Before that task, read and apply ${payload.target.rules}/z-supercent.md.`));
  assert.ok(!text.includes("## Commit prefix (mandatory)"));
});
test("the Codex payload ships the shared preamble, the hook script and one context file per source", () => {
  const { files, hooks } = projectHostPayload(computePayload(KIT, ["general"]), "codex");
  assert.equal(hooks, true);
  assert.deepEqual(Object.keys(files).filter((rel) => rel.startsWith(".codex/z-hooks/")).sort(),
    [".codex/z-hooks/context/_shared.md", ".codex/z-hooks/context/z-agent-kit.md", ".codex/z-hooks/inject-context.cjs"]);
  assert.match(files[".codex/z-hooks/context/_shared.md"].content.toString("utf8"), /Task routing is instruction-based/);
});
