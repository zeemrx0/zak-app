const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { hostTarget } = require("../../../src/kit-engine/shared/target-contract");
const { readHostLock } = require("../../../src/kit-engine/hosts/shared/host-install-lock");
const { planHost } = require("../../../src/kit-engine/hosts/shared/host-install-plan");
const { applyHost } = require("../../../src/kit-engine/hosts/shared/host-install-apply");
const { hookRels, SIGNATURES } = require("../../../src/kit-engine/hosts/shared/codex-hook-assets");
const { hashBytes } = require("../../../src/kit-engine/core/install-lock");

/** Drives the planner and applier directly for named sources, so a test can interrupt a run at any file. */
const entry = (text) => { const content = Buffer.from(text); return { content, hash: hashBytes(content) }; };
const target = (source) => hostTarget("codex", source);
/** The generated files a source installs: the signed shared script and intro plus its own signed context file. */
const payload = (source, version = "v1") => {
  const rels = hookRels(target(source));
  return { [rels.script]: entry(`${SIGNATURES.script}script ${version}`), [rels.shared]: entry(`${SIGNATURES.context}shared ${version}`),
    [rels.context]: entry(`${SIGNATURES.context}context ${source}`) };
};
const plan = (root, source, args = {}, version, extra = {}) => {
  const { raw, prior } = readHostLock(root, target(source));
  const files = args.uninstall ? {} : { ...payload(source, version), ...extra.files };
  return planHost({ root, target: target(source), hooks: !args.uninstall, prior, raw, kits: [], kitVersion: "1", args, ...extra, files });
};
const apply = (root, source, p, options) => applyHost(root, target(source), p, options);
const run = (root, source, args, version, extra) => { const p = plan(root, source, args, version, extra); apply(root, source, p); return p; };
const lockOf = (root, source) => JSON.parse(fs.readFileSync(path.join(root, `.codex/zak-lock-${source}.json`), "utf8"));
const exists = (root, rel) => fs.existsSync(path.join(root, rel));
const read = (root, rel) => fs.readFileSync(path.join(root, rel), "utf8");
const write = (root, rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
const crashAt = (when, rel) => (at, file) => { if (at === when && file === rel) throw new Error("interrupted"); };
/** Every file left under the root, as paths relative to it. */
const files = (root) => fs.readdirSync(root, { recursive: true }).filter((name) => fs.statSync(path.join(root, name)).isFile());

function project(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "z-hook-shared-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}
module.exports = { entry, target, payload, plan, apply, run, lockOf, exists, read, write, crashAt, files, project };
