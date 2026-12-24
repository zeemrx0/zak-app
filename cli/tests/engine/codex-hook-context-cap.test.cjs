const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { computePayload } = require("../../src/kit-engine/core/install-payload");
const { hashBytes } = require("../../src/kit-engine/core/install-lock");
const { projectHostPayload } = require("../../src/kit-engine/hosts/shared/host-install-payload");
const { projectGlobalPayload } = require("../../src/kit-engine/global/global-install-payload");
const { HOOK_CONTEXT_CAP, hookRels, contextSize, rootLine } = require("../../src/kit-engine/hosts/shared/codex-hook-assets");
const { fixture, prepare, apply, put, cleanup } = require("./helpers/host-sandbox.cjs");
const { codexHookSandbox } = require("./helpers/codex-hook-cli.cjs");
const { globalTarget } = require("../../src/kit-engine/global/global-targets");

const KITS = path.join(__dirname, "fixtures/kits");
const ALL = ["general", "delegation", "game-dev", "unity", "supercent", "luna"];
const entry = (size) => { const content = Buffer.alloc(size, "x"); return { content, hash: hashBytes(content) }; };
const contexts = (files) => Object.entries(files).filter(([rel]) => rel.includes("/context/") || rel.startsWith("z-hooks/context/")).map(([, file]) => file.content);

test("the cap is the documented 9,000 bytes", () => assert.equal(HOOK_CONTEXT_CAP, 9000));

test("the real payload of every kit stays well under the cap in project and global scope", () => {
  for (const kits of [["general"], ALL]) {
    const source = computePayload(KITS, kits);
    const project = contextSize(contexts(projectHostPayload(source, "codex").files));
    const global = contextSize(contexts(projectGlobalPayload(source, globalTarget("codex", { HOME: "/tmp/h" })).files));
    assert.ok(project > 0 && project < HOOK_CONTEXT_CAP, `${kits}: project ${project}`);
    assert.ok(global < HOOK_CONTEXT_CAP, `${kits}: global ${global}`);
  }
});

test("a payload over the cap blocks the codex install with size, cap and the Codex truncation limit", () => {
  const f = fixture("codex");
  try {
    const rels = hookRels(f.target);
    const lead = Buffer.byteLength(rootLine(f.root)) + 2;
    const over = { ...f.files, [rels.shared]: entry(2000), [rels.context]: entry(HOOK_CONTEXT_CAP) };
    const plan = prepare({ ...f, files: over });
    assert.equal(plan.issues.length, 1);
    assert.match(plan.issues[0], new RegExp(`Codex hook context is ${(11002 + lead).toLocaleString("en-US")} bytes, above the 9,000-byte cap`));
    assert.match(plan.issues[0], /truncates hook additionalContext to about 10 KB/);
    assert.throws(() => apply({ ...f, files: over }), /blocked/);
    assert.equal(fs.existsSync(path.join(f.root, ".codex")), false, "nothing is written");
    const exact = { ...f.files, [rels.shared]: entry(1000), [rels.context]: entry(HOOK_CONTEXT_CAP - 1002 - lead) };
    assert.deepEqual(prepare({ ...f, files: exact }).issues, [], "the root line the project hook prints counts toward the cap");
    assert.equal(prepare({ ...f, files: { ...exact, [rels.shared]: entry(1001) } }).issues.length, 1);
  } finally { cleanup(f); }
});

test("the cap counts the context files other sources already installed", () => {
  const f = fixture("codex");
  try {
    const rels = hookRels(f.target);
    fs.mkdirSync(path.join(f.root, rels.contextDir), { recursive: true });
    fs.writeFileSync(path.join(f.root, rels.contextDir, "other-kit.md"), "y".repeat(6000));
    const files = { ...f.files, [rels.shared]: entry(500), [rels.context]: entry(3000) };
    assert.match(prepare({ ...f, files }).issues.join(), /above the 9,000-byte cap/);
    assert.deepEqual(prepare({ ...f, files }, { uninstall: true }).issues, [], "uninstall is never blocked by size");
  } finally { cleanup(f); }
});

test("the cap applies to a source that adds no context file of its own", () => {
  const f = fixture("codex");
  try {
    const rels = hookRels(f.target);
    fs.mkdirSync(path.join(f.root, rels.contextDir), { recursive: true });
    fs.writeFileSync(path.join(f.root, rels.contextDir, "other-kit.md"), "y".repeat(8600));
    fs.writeFileSync(path.join(f.root, rels.context), "z".repeat(9500));
    const files = { [rels.shared]: entry(500) };
    const lead = Buffer.byteLength(rootLine(f.root)) + 2;
    assert.match(prepare({ ...f, files }).issues.join(), new RegExp(`Codex hook context is ${(18604 + lead).toLocaleString("en-US")} bytes`), "a file the hook prints counts even when no lock records it");
    fs.rmSync(path.join(f.root, rels.contextDir, "other-kit.md"));
    assert.match(prepare({ ...f, files }).issues.join(), new RegExp(`Codex hook context is ${(10002 + lead).toLocaleString("en-US")} bytes`));
    fs.rmSync(path.join(f.root, rels.context));
    assert.deepEqual(prepare({ ...f, files }).issues, []);
  } finally { cleanup(f); }
});

test("a context file that appears between planning and applying is caught before anything is written", () => {
  const f = fixture("codex");
  try {
    const rels = hookRels(f.target);
    const files = { ...f.files, [rels.shared]: entry(500), [rels.context]: entry(3000) };
    const options = { beforeApply: () => put(f, `${rels.contextDir}/late.md`, "y".repeat(6000)) };
    assert.throws(() => apply({ ...f, files }, {}, options), /above the 9,000-byte cap/);
    assert.equal(fs.existsSync(path.join(f.root, rels.script)), false);
    assert.equal(fs.existsSync(path.join(f.root, f.target.lock)), false);
  } finally { cleanup(f); }
});

test("a pre-existing file named like a source without rules still counts toward the cap", (t) => {
  const f = codexHookSandbox(t);
  fs.mkdirSync(f.path(".codex/z-hooks/context"), { recursive: true });
  fs.writeFileSync(f.path(".codex/z-hooks/context/game-dev.md"), "g".repeat(9500));
  const blocked = f.project("--source-name", "game-dev");
  assert.equal(blocked.code, 1);
  assert.match(blocked.report.issues.join(), /above the 9,000-byte cap/);
  assert.equal(fs.existsSync(f.path(".codex/hooks.json")), false);
  assert.equal(fs.readFileSync(f.path(".codex/z-hooks/context/game-dev.md"), "utf8").length, 9500, "the user's file is untouched");
});

/** Runs the installed script's source with a fake file system and capture of stdout, so no real directory needs a huge path. */
function runScript({ dirname, files, args }) {
  const source = fs.readFileSync(path.resolve(__dirname, "../../src/kit-engine/hosts/shared/codex-context-hook.cjs"), "utf8").replace(/^#!.*\n/, "");
  let out = "";
  const fake = { readdirSync: () => Object.keys(files), readFileSync: (file) => file === 0 ? "{}" : files[path.basename(file)], existsSync: () => false, realpathSync: (x) => x };
  const load = (name) => name === "node:fs" ? fake : require(name);
  new Function("require", "__dirname", "process", source)(load, dirname, { argv: ["node", "x", ...args], cwd: () => "/", stdout: { write: (text) => { out += text; } } });
  return out;
}

test("the hook script never prints more than the cap and names only the context folder instead of a truncated body", (t) => {
  const f = codexHookSandbox(t);
  assert.equal(f.project("--kit", "general").code, 0);
  const script = f.path(".codex/z-hooks/inject-context.cjs");
  fs.writeFileSync(f.path(".codex/z-hooks/context/late.md"), "y".repeat(9500));
  const out = f.hook(script, ["SessionStart"], f.root);
  const text = JSON.parse(out.stdout).hookSpecificOutput.additionalContext;
  assert.ok(Buffer.byteLength(text) < HOOK_CONTEXT_CAP);
  assert.ok(!text.includes("yyyy") && !text.includes("# zAgentKit"), "no body is inlined");
  assert.ok(text.includes(f.path(".codex/z-hooks/context")));
  for (const name of ["_shared.md", "late.md", "z-agent-kit.md"]) assert.ok(!text.includes(name), `${name} is not listed one by one`);
  assert.match(fs.readFileSync(script, "utf8"), new RegExp(`const CAP = ${HOOK_CONTEXT_CAP};`), "the script and the installer share one cap");
});

test("fifty long markdown file names over the cap still print at most the cap", (t) => {
  const f = codexHookSandbox(t);
  assert.equal(f.project("--kit", "general").code, 0);
  for (let index = 0; index < 50; index++) fs.writeFileSync(f.path(".codex/z-hooks/context", `${"n".repeat(200)}-${index}.md`), "z".repeat(300));
  const out = f.hook(f.path(".codex/z-hooks/inject-context.cjs"), ["SessionStart"], f.root);
  assert.ok(Buffer.byteLength(out.stdout) <= HOOK_CONTEXT_CAP, `${Buffer.byteLength(out.stdout)} bytes`);
  const text = JSON.parse(out.stdout).hookSpecificOutput.additionalContext;
  assert.match(text, /^zAgentKit install root: /);
  assert.ok(!text.includes("nnnnnnnn"));
});

test("the hook prints nothing when even the short notice is over the cap, and never a truncated body", () => {
  const dirname = path.join("/", "d".repeat(9100), "z-hooks");
  const out = runScript({ dirname, files: { "_shared.md": "x".repeat(9500) }, args: ["SessionStart"] });
  assert.equal(out, "", "the notice would carry a 9,100-byte path");
  const notice = runScript({ dirname: "/p/.codex/z-hooks", files: { "_shared.md": "x".repeat(9500) }, args: ["SessionStart"] });
  assert.match(JSON.parse(notice).hookSpecificOutput.additionalContext, /^zAgentKit install root: \/p\n\nThe zAgentKit guidance is larger[^]*\/p\/\.codex\/z-hooks\/context/);
  const inline = runScript({ dirname: "/p/.codex/z-hooks", files: { "_shared.md": "short" }, args: ["SessionStart"] });
  assert.match(JSON.parse(inline).hookSpecificOutput.additionalContext, /^zAgentKit install root: \/p\n\nshort$/);
});

test("a real install of a source without rule files is blocked by the other sources' context", (t) => {
  const f = codexHookSandbox(t);
  assert.equal(f.project("--source-name", "general").code, 0);
  fs.writeFileSync(f.path(".codex/z-hooks/context/other-kit.md"), "y".repeat(8600));
  const blocked = f.project("--source-name", "game-dev");
  assert.equal(blocked.code, 1);
  assert.match(blocked.report.issues.join(), /above the 9,000-byte cap/);
  assert.equal(fs.existsSync(f.path(".codex/zak-lock-game-dev.json")), false);
  const update = f.project("--source-name", "general");
  assert.equal(update.code, 1, "an update of a source that already installed is checked too");
});
