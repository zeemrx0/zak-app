/** Plan steps for the Codex context hook: shared hook files, hooks.json registration, AGENTS.md span migration and the size cap. */
const fs = require("fs");
const path = require("path");
const { destination, readBytes, equalBytes } = require("./host-install-safety");
const { HOOK_EVENTS, hookRels, hookEntries, isOwnedHandler, isSigned, rootLine, contextSize, capIssue } = require("./codex-hook-assets");
const { addEntries, removeEntries } = require("./hooks-json-edit");
const { stripSpan } = require("./legacy-startup-strip");
const { sharedHookHeld } = require("./sibling-locks");

const HOOKS_KIND = "hooks-registration";
/** A strict decode, so a byte that is not UTF-8 is refused instead of being rewritten as U+FFFD. A BOM stays in the text. */
const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** Pull the generated hook files out of a payload. They are rewritten on every run and never tracked per file. */
function splitAssets(target, files) {
  const rels = hookRels(target), keep = new Set([rels.script, rels.shared, rels.context]);
  const assets = {}, rest = {};
  for (const [rel, entry] of Object.entries(files)) (target.name === "codex" && keep.has(rel) ? assets : rest)[rel] = entry;
  return { assets, rest };
}

/**
 * Write or remove the hook script and the context files. A file is the kit's only when it starts with its
 * signature, so nothing here depends on what a lock claims. Install replaces a signed file and reports an unsigned
 * one as an unowned conflict that `--force` replaces. Uninstall removes a signed file only when this source's lock
 * records the hook; the script and the shared intro also wait until no other source records it, which apply
 * re-reads (`ifLast`). Every other existing file stays and is named in a warning.
 */
function planHookAssets({ root, target, prior, uninstall, args, assets, siblings, snapshots, hookOps, conflicts, warnings }) {
  const rels = hookRels(target), kinds = { [rels.script]: "script", [rels.shared]: "context", [rels.context]: "context" };
  const held = sharedHookHeld(siblings);
  // A run that never committed its lock left no hook record there; the receipt's intended writes stand in for it.
  const recorded = (rel) => prior?.hooks || args.receipt?.intended?.[rel];
  const read = (rel) => { const bytes = readBytes(destination(root, target, rel)); snapshots.set(rel, bytes); return bytes; };
  const write = (rel, before, after, extra) => { if (!equalBytes(before, after)) hookOps.push({ rel, kind: "file", before, after, ...extra }); };
  for (const rel of [rels.script, rels.shared, rels.context]) {
    const before = read(rel), shared = rel !== rels.context, signed = isSigned(before, kinds[rel]);
    if (!uninstall) {
      const after = assets[rel]?.content;
      if (!after) { if (signed && !shared) write(rel, before, null); }
      else if (before && !signed && !args.force) conflicts.push({ rel, kind: "file", reason: "unowned" });
      else write(rel, before, after);
    } else if (before && signed && recorded(rel)) write(rel, before, null, shared ? { ifLast: true } : undefined);
    else if (before && !(shared && held)) warnings.push(`${rel} was left in place: it has no kit signature, or this source's lock records no hook`);
  }
}

/**
 * Register or unregister the kit's entries in hooks.json. Ownership is the sentinel at the start of each handler's
 * command, so the file's own bytes decide what is removed.
 * @returns {{ path: string, context?: true }|undefined} the lock record for this source; it only tells peers this source is live
 */
function planHooksJson({ root, target, prior, uninstall, args, wanted, assets, snapshots, registerOps, issues }) {
  const rel = hookRels(target).hooksJson;
  if (uninstall ? !prior?.hooks && !args.receipt?.intended?.[rel] : !wanted) return prior?.hooks;
  const bytes = readBytes(destination(root, target, rel, true));
  snapshots.set(rel, bytes);
  let text = null;
  if (bytes) {
    try { text = STRICT_UTF8.decode(bytes); }
    catch { issues.push("hooks.json is not valid UTF-8; resolve it manually"); return prior?.hooks; }
  }
  const change = (after, extra) => {
    const next = after === null ? null : Buffer.from(after);
    if (!equalBytes(bytes, next)) registerOps.push({ rel, kind: HOOKS_KIND, before: bytes, after: next, ...extra });
  };
  try {
    if (uninstall) {
      if (text !== null) change(removeEntries(text, HOOK_EVENTS, isOwnedHandler), { ifLast: true });
      return undefined;
    }
    change(addEntries(text, hookEntries(target, root), isOwnedHandler).text);
    return { path: rel, ...(assets[hookRels(target).context] ? { context: true } : {}) };
  } catch (error) {
    issues.push(error.message);
    return prior?.hooks;
  }
}

/**
 * Strip the startup spans that earlier installers wrote into AGENTS.md for this source: its own span, and the shared
 * one. A span goes only when its bytes hash to a value the locks recorded: the source's own record, or for the shared
 * span the record of any source with the same owner. Any source of that owner rewrote the shared span, so the locks
 * can record different hashes for it. The shared span stays while a peer's record still equals its bytes, because
 * that peer can prove it as its own; a peer whose record differs holds nothing. A shared span that is no longer in
 * the file is skipped. Every eligible span is checked before any byte changes, and one bad span leaves the whole
 * file as it is. The file is never deleted, even when it ends up empty.
 */
function planLegacyStrip({ root, target, prior, siblings, snapshots, legacyOps, warnings }) {
  if (target.name !== "codex") return;
  const global = target.scope === "user" ? "global:" : "";
  const owner = prior?.shared?.owner, sharedName = `z:codex:${global}shared:${owner}`;
  if (!prior?.startup && !owner) return;
  const bytes = readBytes(destination(root, target, "AGENTS.md", true));
  snapshots.set("AGENTS.md", bytes);
  if (!bytes) return;
  const spans = prior.startup ? [[`z:codex:${global}${target.source}`, prior.startup.hash]] : [];
  const held = owner && siblings.legacy.some((peer) => peer.owner === owner && !stripSpan(bytes, sharedName, peer.hash).problem);
  if (owner && !held && !stripSpan(bytes, sharedName, prior.shared.hash).missing) spans.push([sharedName, prior.shared.hash]);
  if (!spans.length) return;
  const problems = spans.flatMap(([name, hash]) => { const { problem } = stripSpan(bytes, name, hash); return problem ? [`${name}: ${problem}`] : []; });
  let next = bytes;
  if (!problems.length) for (const [name, hash] of spans) next = stripSpan(next, name, hash).bytes;
  else warnings.push(`AGENTS.md was left untouched, with no span removed: ${problems.join("; ")}; remove the spans manually if you want them gone`);
  if (equalBytes(bytes, next)) return;
  legacyOps.push({ rel: "AGENTS.md", kind: "startup-migration", before: bytes, after: next });
  if (!next.toString().trim()) warnings.push("AGENTS.md is empty after removing the kit spans; it was left in place");
}

/**
 * Size issue for the context the hook will print after this run: its root line (project scope) and every .md file in
 * the context folder, with this run's bytes in place of the files it writes and without a kit-signed file it removes.
 * Files nobody here recorded count too, because the hook prints them.
 */
function hookCapIssue({ root, target, assets }) {
  const rels = hookRels(target), contextName = path.basename(rels.context);
  const dir = path.dirname(destination(root, target, rels.shared));
  const desired = new Map(Object.entries(assets).filter(([rel]) => rel.endsWith(".md")).map(([rel, entry]) => [path.basename(rel), entry.content]));
  const removed = !desired.has(contextName) && isSigned(readBytes(path.join(dir, contextName)), "context") ? contextName : null;
  let names = [];
  try { names = fs.readdirSync(dir).filter((name) => name.endsWith(".md")); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  const parts = [...new Set([...names, ...desired.keys()])].filter((name) => name !== removed)
    .map((name) => desired.get(name) ?? readBytes(path.join(dir, name))).filter(Boolean);
  return capIssue(contextSize(parts, target.scope === "user" ? [] : [rootLine(root)]));
}

module.exports = { splitAssets, planHookAssets, planHooksJson, planLegacyStrip, hookCapIssue };
