const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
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

/** Two sources from the previous release where the second update rewrote the shared span, so the two locks record different shared hashes. */
function newerSharedSpan(t) {
  const f = codexHookSandbox(t);
  restoreHeadInstall("project-two-sources-newer-shared", f.root);
  assert.notEqual(lockOf(f, "luna").shared.hash, lockOf(f, "supercent").shared.hash, "the locks disagree about the shared span");
  return f;
}

for (const [action, args] of [["migrating", []], ["uninstalling", ["--uninstall"]]]) for (const order of [["luna", "supercent"], ["supercent", "luna"]]) {
  test(`${action} ${order.join(" then ")} strips both spans and the shared span when the locks record different shared hashes`, (t) => {
    const f = newerSharedSpan(t);
    for (const source of order) {
      const result = f.project("--source-name", source, ...args);
      assert.equal(result.code, 0, result.out);
      assert.deepEqual(result.report.warnings.filter((warning) => warning.includes("AGENTS.md")), [], `${source}: no span problem`);
    }
    assert.equal(read(f.path("AGENTS.md")), USER_BEFORE + USER_AFTER);
  });
}

test("a shared span that no lock's recorded hash matches keeps the whole file, whichever source runs", (t) => {
  const f = newerSharedSpan(t);
  const edited = read(f.path("AGENTS.md")).replace("Newer shared intro line from a later release.", "My own words.");
  assert.notEqual(edited, read(f.path("AGENTS.md")));
  fs.writeFileSync(f.path("AGENTS.md"), edited);
  for (const source of ["luna", "supercent"]) {
    const result = f.project("--source-name", source);
    assert.equal(result.code, 0, result.out);
    assert.match(result.report.warnings.join("\n"), /AGENTS\.md was left untouched, with no span removed: z:codex:shared:z-agent-kit/);
    assert.equal(read(f.path("AGENTS.md")), edited);
  }
});

test("one malformed eligible span leaves the whole file alone, so an intact shared span is not stripped either", (t) => {
  const f = codexHookSandbox(t);
  restoreHeadInstall("project-default-source", f.root);
  const original = read(f.path("AGENTS.md"));
  const [source] = spans(original).filter((name) => !name.includes(":shared:"));
  assert.ok(spans(original).some((name) => name.includes(":shared:")), "the shared span is present");
  const broken = original.replace(`<!-- ${source}:end -->\n`, "");
  assert.notEqual(broken, original);
  fs.writeFileSync(f.path("AGENTS.md"), broken);
  const result = f.project("--kit", "supercent");
  assert.equal(result.code, 0, result.out);
  assert.equal(read(f.path("AGENTS.md")), broken, "neither span was stripped");
  assert.match(result.report.warnings.join("\n"), new RegExp(`AGENTS\\.md was left untouched, with no span removed: ${source}`));
  assert.equal(f.project("--kit", "supercent", "--check").code, 0);
});

test("a source that migrates last keeps the file as it is when its own span is damaged and the shared span is intact", (t) => {
  const f = twoSources(t);
  assert.equal(f.project("--source-name", "luna").code, 0);
  const broken = read(f.path("AGENTS.md")).replace("<!-- z:codex:supercent:end -->\n", "");
  fs.writeFileSync(f.path("AGENTS.md"), broken);
  const result = f.project("--source-name", "supercent");
  assert.equal(result.code, 0, result.out);
  assert.equal(read(f.path("AGENTS.md")), broken);
  assert.deepEqual(spans(read(f.path("AGENTS.md"))), ["z:codex:shared:z-agent-kit", "z:codex:supercent"]);
});
