const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { codexHookSandbox } = require("./helpers/codex-hook-cli.cjs");
const { restoreHeadInstall } = require("./helpers/head-install-fixture.cjs");

const read = (file) => fs.readFileSync(file, "utf8");
const lockOf = (f, source) => JSON.parse(read(f.path(`.codex/zak-lock-${source}.json`)));
const spans = (text) => [...text.matchAll(/<!-- (z:codex:[^ ]+):begin -->/g)].map((match) => match[1]);
const USER_BEFORE = "# Team notes\n\nBefore kit.\n";
const USER_AFTER = "\n## After kit\n\nUser text after.\n";

/** A project that the previous release installed for two sources, with user text around the kit spans. */
function twoSources(t) {
  const f = codexHookSandbox(t);
  restoreHeadInstall("project-two-sources", f.root);
  return f;
}

test("the previous release wrote the lock records and span names that the migration reads", (t) => {
  const f = twoSources(t);
  const lock = lockOf(f, "luna");
  assert.equal(lock.lockVersion, 3);
  assert.deepEqual([lock.startup.kind, lock.shared.kind, lock.shared.owner], ["managed-section", "shared-section", "z-agent-kit"]);
  assert.deepEqual(spans(read(f.path("AGENTS.md"))), ["z:codex:shared:z-agent-kit", "z:codex:luna", "z:codex:supercent"]);
});

test("migrating one source strips only its span and keeps the span of a source that has not migrated", (t) => {
  const f = twoSources(t);
  const result = f.project("--source-name", "luna");
  assert.equal(result.code, 0, result.out);
  assert.deepEqual(spans(read(f.path("AGENTS.md"))), ["z:codex:shared:z-agent-kit", "z:codex:supercent"]);
  assert.equal(lockOf(f, "luna").startup, undefined);
  assert.ok(lockOf(f, "supercent").startup, "the peer lock still records its span");
  assert.ok(read(f.path("AGENTS.md")).startsWith("<!-- z:codex:shared:z-agent-kit:begin -->"));
  assert.ok(read(f.path("AGENTS.md")).includes(USER_BEFORE + USER_AFTER));
});

test("the last source to migrate strips the shared span and leaves exactly the user text", (t) => {
  const f = twoSources(t);
  for (const source of ["luna", "supercent"]) assert.equal(f.project("--source-name", source).code, 0);
  assert.equal(read(f.path("AGENTS.md")), USER_BEFORE + USER_AFTER);
  assert.equal(f.project("--source-name", "luna", "--check").code, 0);
});

test("uninstalling one old source keeps the guidance of the source that is still installed", (t) => {
  const f = twoSources(t);
  assert.equal(f.project("--source-name", "luna", "--uninstall").code, 0);
  assert.deepEqual(spans(read(f.path("AGENTS.md"))), ["z:codex:shared:z-agent-kit", "z:codex:supercent"]);
  assert.equal(f.project("--source-name", "supercent", "--uninstall").code, 0);
  assert.equal(read(f.path("AGENTS.md")), USER_BEFORE + USER_AFTER);
});

test("AGENTS.md is never deleted, even when only kit spans were in it", (t) => {
  const f = codexHookSandbox(t);
  restoreHeadInstall("project-default-source", f.root);
  assert.equal(spans(read(f.path("AGENTS.md"))).length, 2);
  const result = f.project("--kit", "supercent");
  assert.equal(result.code, 0, result.out);
  assert.equal(read(f.path("AGENTS.md")), "");
  assert.match(result.report.warnings.join("\n"), /AGENTS\.md is empty.*left in place/);
  assert.equal(f.project("--uninstall").code, 0);
  assert.ok(fs.existsSync(f.path("AGENTS.md")));
});

test("a global install from the previous release migrates its global-prefixed spans", (t) => {
  const f = codexHookSandbox(t);
  restoreHeadInstall("global-single-source", f.home);
  const agents = path.join(f.home, ".codex/AGENTS.md");
  assert.deepEqual(spans(read(agents)), ["z:codex:global:shared:z-agent-kit", "z:codex:global:supercent"]);
  const result = f.global("--source-name", "supercent");
  assert.equal(result.code, 0, result.out);
  assert.equal(read(agents), "");
  assert.equal(fs.existsSync(path.join(f.home, ".codex/hooks.json")), true);
});

test("unpaired, repeated or edited spans of the migrating source warn and leave AGENTS.md byte-identical", (t) => {
  const edits = [
    (text) => text.replace("<!-- z:codex:luna:end -->\n", ""),
    (text) => text + "<!-- z:codex:luna:end -->\n",
    (text) => text.replace("Apply Luna (Playwork)", "Apply my edited Luna"),
  ];
  for (const damage of edits) {
    const f = twoSources(t);
    const broken = damage(read(f.path("AGENTS.md")));
    fs.writeFileSync(f.path("AGENTS.md"), broken);
    const result = f.project("--source-name", "luna");
    assert.equal(result.code, 0, result.out);
    assert.match(result.report.warnings.join("\n"), /AGENTS\.md was left untouched, with no span removed: z:codex:luna/);
    assert.equal(read(f.path("AGENTS.md")), broken);
    assert.equal(lockOf(f, "luna").startup, undefined, "the old record is dropped either way");
  }
});

test("a span that holds other markers no longer matches its recorded bytes, so nothing is lost", (t) => {
  const f = twoSources(t);
  const nested = read(f.path("AGENTS.md")).replace("<!-- z:codex:luna:end -->\n", "<!--ours:begin-->\nmine\n<!--ours:end-->\n<!-- z:codex:luna:end -->\n");
  fs.writeFileSync(f.path("AGENTS.md"), nested);
  const result = f.project("--source-name", "luna");
  assert.equal(result.code, 0, result.out);
  assert.match(result.report.warnings.join("\n"), /z:codex:luna: the z:codex:luna span differs from the bytes the installer recorded/);
  assert.equal(read(f.path("AGENTS.md")), nested);
});

test("an unpaired marker with another source's name never costs the migrating source its span or the user a byte", (t) => {
  const f = twoSources(t);
  const stray = read(f.path("AGENTS.md")) + "<!-- z:codex:ghost:begin -->\nunfinished\n";
  fs.writeFileSync(f.path("AGENTS.md"), stray);
  assert.equal(f.project("--source-name", "luna").code, 0);
  const after = read(f.path("AGENTS.md"));
  assert.ok(!after.includes("z:codex:luna"));
  assert.equal(after, stray.replace(/<!-- z:codex:luna:begin -->[\s\S]*?<!-- z:codex:luna:end -->\n/, ""));
});

test("a check on an old install reports the pending migration and writes nothing", (t) => {
  const f = twoSources(t);
  const before = read(f.path("AGENTS.md"));
  const result = f.project("--source-name", "luna", "--check");
  assert.equal(result.code, 2);
  assert.ok(result.report.operations.some(({ rel }) => rel === "AGENTS.md"));
  assert.equal(read(f.path("AGENTS.md")), before);
});

test("an install without an old record never has AGENTS.md read or changed", (t) => {
  const f = codexHookSandbox(t);
  assert.equal(f.project("--kit", "general").code, 0);
  const text = `user text\n<!-- z:codex:z-agent-kit:begin -->\nx\n<!-- z:codex:z-agent-kit:end -->\n`;
  fs.writeFileSync(f.path("AGENTS.md"), text);
  assert.equal(f.project("--uninstall").code, 0);
  assert.equal(read(f.path("AGENTS.md")), text);
});

test("lock versions the previous release already refused stay refused", (t) => {
  const f = codexHookSandbox(t);
  fs.mkdirSync(f.path(".codex"));
  const lock = { lockVersion: 2, source: "z-agent-kit", target: "codex", scope: "repository", kitVersion: "", kits: [], files: {} };
  fs.writeFileSync(f.path(".codex/zak-lock-z-agent-kit.json"), JSON.stringify(lock));
  const refused = f.project("--kit", "supercent");
  assert.equal(refused.code, 1);
  assert.match(refused.out, /unsupported host lock/);
  fs.rmSync(f.path(".codex/zak-lock-z-agent-kit.json"));
  fs.writeFileSync(f.path(".codex/z-lock.json"), "{}");
  assert.match(f.project("--kit", "supercent").out, /tier-based zAgentKit install/);
});

test("a peer span nested inside the migrating span changes its bytes, so the migration warns and the peer's guidance survives", (t) => {
  const f = twoSources(t);
  const text = read(f.path("AGENTS.md"));
  const end = "<!-- z:codex:luna:end -->\n", peerEnd = "<!-- z:codex:supercent:end -->\n";
  const peer = text.slice(text.indexOf("<!-- z:codex:supercent:begin -->"), text.indexOf(peerEnd) + peerEnd.length);
  const luna = text.indexOf(end);
  const nested = text.slice(0, luna) + peer + text.slice(luna);
  fs.writeFileSync(f.path("AGENTS.md"), nested);
  const result = f.project("--source-name", "luna");
  assert.equal(result.code, 0, result.out);
  assert.match(result.report.warnings.join("\n"), /AGENTS\.md was left untouched, with no span removed: z:codex:luna/);
  assert.equal(read(f.path("AGENTS.md")), nested);
});
