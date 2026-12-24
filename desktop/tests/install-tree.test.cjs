"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { jobRequest, buildSourceTree, itemKey, splitKey, linkFlags, closure, requiredBy, nodeState, toggleNode, itemDelta, followSummary, buildTree, sameSet } = require("../ui/install-tree.js");

const item = (kit, category, label, requires = []) => ({ id: `${kit}/${category}/${label}`, kit, category, label, requires });
const ids = (...labels) => labels.map((l) => `general/skills/${l}`);

// chain: a -> b -> c. diamond: top -> left, right; left -> base; right -> base.
const CHAIN = [item("general", "skills", "a", ids("b")), item("general", "skills", "b", ids("c")), item("general", "skills", "c")];
const DIAMOND = [
  item("general", "skills", "top", ids("left", "right")),
  item("general", "skills", "left", ids("base")),
  item("general", "skills", "right", ids("base")),
  item("general", "skills", "base"),
];

test("closure follows a chain to its end", () => {
  assert.deepEqual([...closure(new Set(ids("a")), CHAIN)].sort(), ids("a", "b", "c"));
  assert.deepEqual([...closure(new Set(ids("b")), CHAIN)].sort(), ids("b", "c"));
  assert.deepEqual([...closure(new Set(), CHAIN)], []);
});

test("closure visits a shared dependency once in a diamond", () => {
  assert.deepEqual([...closure(new Set(ids("top")), DIAMOND)].sort(), ids("base", "left", "right", "top"));
  assert.deepEqual([...closure(new Set(ids("left", "right")), DIAMOND)].sort(), ids("base", "left", "right"));
});

test("closure survives a cycle and drops unknown IDs", () => {
  const loop = [item("general", "skills", "x", ids("y")), item("general", "skills", "y", ids("x", "ghost"))];
  assert.deepEqual([...closure(new Set(ids("x")), loop)].sort(), ids("x", "y"));
  assert.deepEqual([...closure(new Set(["general/skills/ghost"]), loop)], []);
});

test("requiredBy lists every requirer that keeps an item checked", () => {
  const map = requiredBy(new Set(ids("left", "right")), DIAMOND);
  assert.deepEqual(map.get("general/skills/base"), ["left", "right"]);
  assert.equal(map.has("general/skills/left"), false);
});

test("requiredBy ignores requirers that are not checked", () => {
  const map = requiredBy(new Set(ids("left")), DIAMOND);
  assert.deepEqual(map.get("general/skills/base"), ["left"]);
  assert.equal(map.has("general/skills/right"), false);
});

// The real unity kit: the core rule and the asset conventions rule require each other, and a skill shares a label
// with a rule. The luna pair has the same shape.
const unity = (category, label, requires = []) => ({ id: `unity/${category}/${label}`, kit: "unity", category, label, requires });
const UNITY = [
  unity("rules", "z-unity-core.md", ["unity/rules/z-unity-asset-conventions.md", "unity/skills/z-unity-asset-conventions"]),
  unity("rules", "z-unity-asset-conventions.md", ["unity/rules/z-unity-core.md"]),
  unity("skills", "z-unity-asset-conventions", ["unity/rules/z-unity-asset-conventions.md"]),
  unity("skills", "z-unity-code-review", ["unity/rules/z-unity-core.md"]),
];
const UNITY_IDS = UNITY.map((i) => i.id);
const CORE = "unity/rules/z-unity-core.md";

test("requiredBy does not lock the item that started a dependency cycle", () => {
  const map = requiredBy(new Set([CORE]), UNITY);
  assert.equal(map.has(CORE), false, "nothing outside the cycle needs z-unity-core");
  assert.deepEqual(map.get("unity/rules/z-unity-asset-conventions.md"), ["z-unity-asset-conventions", "z-unity-core.md"]);
  assert.deepEqual(map.get("unity/skills/z-unity-asset-conventions"), ["z-unity-core.md"]);
});

test("requiredBy lists one label per requirer", () => {
  const map = requiredBy(new Set([CORE]), UNITY);
  const labels = map.get("unity/rules/z-unity-asset-conventions.md");
  assert.deepEqual(labels, [...new Set(labels)]);
});

test("unchecking the unity kit clears a cycle that was checked through one rule", () => {
  const explicit = new Set([CORE]);
  const checked = closure(explicit, UNITY);
  assert.equal(checked.size, 3, "core, asset rule and asset skill; the review skill stays off");
  const all = toggleNode(explicit, UNITY_IDS, checked);
  assert.equal(closure(all, UNITY).size, 4, "a partly checked kit checks everything first");
  const next = toggleNode(all, UNITY_IDS, closure(all, UNITY));
  assert.equal(next.size, 0);
  assert.equal(closure(next, UNITY).size, 0, "nothing from unity remains");
});

test("unchecking the unity kit clears an install whose items are all explicit", () => {
  const explicit = new Set(UNITY_IDS);
  const checked = closure(explicit, UNITY);
  const next = toggleNode(explicit, UNITY_IDS, checked);
  assert.equal(closure(next, UNITY).size, 0);
});

test("unchecking a kind keeps what a checked item outside the kind needs", () => {
  const explicit = new Set([...UNITY_IDS.filter((id) => id.includes("/skills/z-unity-code-review"))]);
  const checked = closure(explicit, UNITY);
  const rules = UNITY_IDS.filter((id) => id.includes("/rules/"));
  const next = toggleNode(explicit, rules, checked);
  assert.deepEqual([...closure(next, UNITY)].sort(), [...checked].sort(), "the review skill still pulls the rules in");
});

test("nodeState is on, off or mixed", () => {
  const checked = new Set(ids("a", "b"));
  assert.equal(nodeState(ids("a", "b"), checked), "on");
  assert.equal(nodeState(ids("a", "c"), checked), "mixed");
  assert.equal(nodeState(ids("c"), checked), "off");
  assert.equal(nodeState([], checked), "off");
});

test("toggleNode checks every unchecked ID of a partly checked node", () => {
  const explicit = new Set(ids("c"));
  const checked = closure(explicit, CHAIN);
  const next = toggleNode(explicit, ids("a", "b", "c"), checked);
  assert.deepEqual([...next].sort(), ids("a", "b", "c"));
  assert.deepEqual([...explicit], ids("c"), "the input set is not changed");
});

test("toggleNode unchecks a fully checked node and drops its explicit IDs", () => {
  const explicit = new Set(ids("a", "c"));
  const checked = closure(explicit, CHAIN);
  const next = toggleNode(explicit, ids("a", "c"), checked);
  assert.equal(next.size, 0);
});

test("toggleNode keeps an item that a checked item outside the node requires", () => {
  const explicit = new Set(ids("a", "c"));
  const checked = closure(explicit, CHAIN);
  const next = toggleNode(explicit, ids("c"), checked);
  assert.deepEqual([...next], ids("a"));
  assert.deepEqual([...closure(next, CHAIN)].sort(), ids("a", "b", "c"));
});

test("toggleNode clears a whole node whose items lock nothing outside it", () => {
  const explicit = new Set(ids("top"));
  const checked = closure(explicit, DIAMOND);
  const next = toggleNode(explicit, ids("top", "left", "right", "base"), checked);
  assert.equal(next.size, 0);
});

test("itemDelta sorts added and removed IDs", () => {
  assert.deepEqual(itemDelta(ids("b", "a"), ids("c", "a", "d")), { added: ids("c", "d"), removed: ids("b") });
  assert.deepEqual(itemDelta([], []), { added: [], removed: [] });
});

test("followSummary names the source and the counts", () => {
  assert.equal(followSummary("Claude Code", 14, 22), "Follows Claude Code. 14 of 22 items.");
});

test("sameSet compares members", () => {
  assert.equal(sameSet(new Set(["a", "b"]), new Set(["b", "a"])), true);
  assert.equal(sameSet(new Set(["a"]), new Set(["a", "b"])), false);
});

const KITS = [
  { id: "unity", name: "Unity", description: "Unity workflows" },
  { id: "general", name: "General", description: "General guidance" },
  { id: "luna", name: "Luna", description: "Luna playables" },
];

test("buildTree groups kits, uses kit names, orders kinds and leaves empty kinds out", () => {
  const items = [
    item("unity", "agents", "z-u-agent"),
    item("general", "skills", "z-b"),
    item("general", "rules", "z-r"),
    item("general", "skills", "z-a"),
  ];
  const tree = buildTree(items, KITS, "s");
  assert.deepEqual(tree.map((k) => k.kit), ["unity", "general"], "luna has no items");
  assert.deepEqual(tree.map((k) => k.name), ["Unity", "General"]);
  const general = tree[1];
  assert.equal(general.description, "General guidance");
  assert.deepEqual(general.kinds.map((k) => k.name), ["Rules", "Skills"]);
  assert.deepEqual(general.kinds[1].items.map((i) => i.label), ["z-a", "z-b"]);
  assert.equal(general.ids.length, 3);
  assert.equal(general.key, "kit:s:general");
  assert.equal(general.kinds[0].key, "kind:s:general/rules");
  assert.equal(general.ids[0], "s:general/skills/z-b", "item keys carry the source");
  assert.equal(general.kinds[1].items[0].rawId, "general/skills/z-a");
});

test("buildTree adds a kit that the kit list omits", () => {
  const tree = buildTree([item("extra", "skills", "z-x")], [{ id: "general", name: "General", description: "" }], "s");
  assert.deepEqual(tree.map((k) => k.kit), ["extra"]);
  assert.equal(tree[0].name, "extra");
});

const inventorySource = (name, kits, items, extra = {}) => ({
  name,
  path: `/kits/${name}`,
  schema: 2,
  source: { name, version: "1.0.0" },
  kits,
  items,
  ...extra,
});
const GENERAL_KIT = { id: "general", name: "General", description: "General guidance" };

test("buildSourceTree groups Source > Kit > Kind > Item for two sources that share a kit ID", () => {
  const a = inventorySource("z-agent-kit", [GENERAL_KIT], [item("general", "skills", "z-ste"), item("general", "rules", "z-core")]);
  const b = inventorySource("team-kit", [{ ...GENERAL_KIT, name: "Team general" }], [item("general", "skills", "z-ste")]);
  const tree = buildSourceTree([a, b]);
  assert.deepEqual(tree.map((s) => s.source), ["z-agent-kit", "team-kit"], "inventory order");
  assert.deepEqual(tree.map((s) => s.key), ["source:z-agent-kit", "source:team-kit"]);
  assert.equal(tree[0].version, "1.0.0");
  assert.deepEqual(tree[0].kits.map((k) => k.name), ["General"]);
  assert.deepEqual(tree[1].kits.map((k) => k.name), ["Team general"]);
  assert.deepEqual(tree[0].kits[0].kinds.map((k) => k.name), ["Rules", "Skills"]);
  const sameItem = "general/skills/z-ste";
  assert.ok(tree[0].ids.includes(itemKey("z-agent-kit", sameItem)));
  assert.deepEqual(tree[1].ids, [itemKey("team-kit", sameItem)]);
  const all = tree.flatMap((s) => s.ids);
  assert.equal(new Set(all).size, all.length, "no key collides across sources");
  const nodeKeys = tree.flatMap((s) => [s.key, ...s.kits.flatMap((k) => [k.key, ...k.kinds.map((x) => x.key)])]);
  assert.equal(new Set(nodeKeys).size, nodeKeys.length, "no node key collides across sources");
});

test("buildSourceTree leaves out a source that could not be read", () => {
  const ok = inventorySource("z-agent-kit", [GENERAL_KIT], [item("general", "skills", "z-ste")]);
  const bad = { name: "broken", path: "/kits/broken", error: "not a kit source" };
  assert.deepEqual(buildSourceTree([bad, ok]).map((s) => s.source), ["z-agent-kit"]);
  assert.deepEqual(buildSourceTree([bad]), []);
  assert.deepEqual(buildSourceTree([]), []);
});

test("buildSourceTree and itemKey keep unprefixed names with dots and underscores", () => {
  const names = [["skills", "my_skill"], ["rules", "style.md"], ["agents", "Helper.v2.md"]];
  const items = names.map(([category, name]) => ({ id: `plain-kit/${category}/${name}`, kit: "plain-kit", category, label: name.replace(/\.md$/, ""), requires: [] }));
  const [source] = buildSourceTree([{ name: "plain-kit", items, kits: [{ id: "plain-kit", name: "plain-kit" }] }]);
  assert.deepEqual(source.kits[0].kinds.flatMap((k) => k.items.map((i) => [i.label, splitKey(i.id).id])),
    [["style", "plain-kit/rules/style.md"], ["my_skill", "plain-kit/skills/my_skill"], ["Helper.v2", "plain-kit/agents/Helper.v2.md"]]);
});

test("itemKey and splitKey round trip an ID that holds slashes and colons", () => {
  const key = itemKey("team-kit", "general/skills/z-a");
  assert.deepEqual(splitKey(key), { source: "team-kit", id: "general/skills/z-a" });
  assert.deepEqual(splitKey(itemKey("s", "a:b")), { source: "s", id: "a:b" });
});

test("jobRequest builds one request per (host, source) pair and always names the source", () => {
  const scope = { kind: "project", path: "/work/app" };
  const jobs = [];
  for (const host of [{ id: "claude" }, { id: "codex" }]) {
    for (const source of ["z-agent-kit", "team-kit"]) jobs.push({ host, source, action: "update", select: [`general/skills/z-${source}`] });
  }
  const reqs = jobs.map((j) => jobRequest(scope, j, true));
  assert.equal(reqs.length, 4);
  assert.deepEqual(reqs.map((r) => `${r.targets.join()}|${r.source}`), ["claude|z-agent-kit", "claude|team-kit", "codex|z-agent-kit", "codex|team-kit"]);
  assert.deepEqual(reqs[0], {
    action: "update",
    targets: ["claude"],
    source: "z-agent-kit",
    kits: [],
    no_kits: [],
    select: ["general/skills/z-z-agent-kit"],
    follow: null,
    no_follow: false,
    scope,
    dry_run: true,
  });
});

test("jobRequest carries follow, unlink and kits", () => {
  const scope = { kind: "global" };
  const host = { id: "codex" };
  const follow = jobRequest(scope, { host, source: "s", action: "install", follow: "claude", kits: ["general"] }, false);
  assert.equal(follow.follow, "claude");
  assert.deepEqual(follow.kits, ["general"]);
  assert.equal(follow.dry_run, false);
  const unlink = jobRequest(scope, { host, source: "s", action: "update", noFollow: true }, false);
  assert.equal(unlink.no_follow, true);
  assert.equal(unlink.follow, null);
});

const LIST = ids("a", "b");

test("linkFlags links an installed host with the flag alone", () => {
  assert.deepEqual(linkFlags({ link: "claude", hostInstalled: true, items: LIST }), { follow: "claude", noFollow: false, select: [], kits: [] });
});

test("linkFlags sends the items with the link for a host that is not installed", () => {
  assert.deepEqual(linkFlags({ link: "claude", hostInstalled: false, items: LIST }), { follow: "claude", noFollow: false, select: LIST, kits: [] });
});

test("linkFlags unlinks with the flag alone while the source is installed", () => {
  assert.deepEqual(linkFlags({ unlink: true, sourceInstalled: true, items: LIST }), { follow: null, noFollow: true, select: [], kits: [] });
});

test("linkFlags sends the current items with an unlink when the source is not installed", () => {
  assert.deepEqual(linkFlags({ unlink: true, sourceInstalled: false, items: LIST }), { follow: null, noFollow: true, select: LIST, kits: [] });
});

test("linkFlags sends the staged items when nothing is linked", () => {
  assert.deepEqual(linkFlags({ items: LIST }), { follow: null, noFollow: false, select: LIST, kits: [] });
});

test("linkFlags sends the source kits with the link for a host that is not installed and a kit-only source", () => {
  const flags = linkFlags({ link: "claude", hostInstalled: false, sourceSaved: false, sourceKits: ["general", "unity"], items: LIST });
  assert.deepEqual(flags, { follow: "claude", noFollow: false, select: [], kits: ["general", "unity"] });
});

test("linkFlags keeps the items for a source that saved its item list", () => {
  const flags = linkFlags({ link: "claude", hostInstalled: false, sourceSaved: true, sourceKits: ["general"], items: LIST });
  assert.deepEqual(flags, { follow: "claude", noFollow: false, select: LIST, kits: [] });
});

test("filtered branches apply only to matching items and leave the full tree intact", () => {
  const tree = buildSourceTree([inventorySource("first", [GENERAL_KIT], CHAIN), inventorySource("second", [GENERAL_KIT], CHAIN)]);
  const checked = new Set(["first:general/skills/a", "second:general/skills/b"]);
  const before = new Set(["first:general/skills/a", "second:general/skills/c"]);
  const { filterTree } = require("../ui/install-tree.js");
  const filtered = filterTree(tree, "SKILLS/B", "selected", checked, before);
  assert.equal(filtered.length, 1);
  assert.deepEqual(filtered[0].ids, ["second:general/skills/b"]);
  assert.deepEqual(filtered[0].kits[0].kinds[0].ids, filtered[0].ids);
  assert.deepEqual(filterTree(tree, "", "changed", checked, before)[0].ids, ["second:general/skills/b", "second:general/skills/c"]);
  assert.deepEqual(filterTree(tree, "unknown", "all", checked, before), []);
  assert.equal(filterTree(tree, "", "all", checked, before), tree);
  assert.equal(tree[1].ids.length, 3);
});

test("source issues deduplicate messages and preserve every source for diagnostics", () => {
  const { sourceIssues } = require("../ui/install-tree.js");
  assert.deepEqual(sourceIssues([["general", "Old lock"], ["other", "Old lock"], ["general", "Old lock"], ["general", "Read failed"], ["valid", null]]),
    [{ message: "Old lock", names: ["general", "other"] }, { message: "Read failed", names: ["general"] }]);
});

test("a failed unlink retries only remaining links and preserves mixed locks by default", () => {
  const { linkState, linkTarget } = require("../ui/install-tree.js");
  const sources = { first: { origLink: null }, second: { origLink: "claude" } };
  const state = intent => linkState(sources, intent, "claude", () => true);
  assert.deepEqual(state(false), { orig: true, on: false, intent: false });
  const targets = intent => Object.values(sources).map(st => linkTarget(st.origLink, state(intent).intent, "claude", true));
  assert.deepEqual(targets(false), [null, null]);
  assert.deepEqual(targets(null), [null, "claude"]);
  assert.deepEqual(targets(true), ["claude", "claude"]);
  sources.second.origLink = null;
  assert.deepEqual(state(false), { orig: false, on: false, intent: null });
  sources.first.error = "Unreadable lock";
  assert.deepEqual(state(false), { orig: false, on: false, intent: false });
});

test("host navigation follows grid order, respects boundaries and handles incomplete rows", () => {
  const { hostIndex } = require("../ui/install-tree.js");
  const move = (index, key) => hostIndex(index, key, 7, 3);
  assert.equal(move(0, "ArrowLeft"), 0);
  assert.equal(move(1, "ArrowRight"), 2);
  assert.equal(move(2, "ArrowRight"), 3);
  assert.equal(move(1, "ArrowDown"), 4);
  assert.equal(move(4, "ArrowDown"), 4);
  assert.equal(move(6, "ArrowUp"), 3);
  assert.equal(move(6, "ArrowRight"), 6);
  assert.equal(move(2, "End"), 6);
  assert.equal(move(6, "Home"), 0);
  assert.equal(move(3, "Tab"), null);
});

test("host relationships use actual source lock IDs independent of host order", () => {
  const { hostRelations } = require("../ui/install-tree.js");
  const hosts = [{ id: "a", label: "First" }, { id: "b", label: "Second" }, { id: "c", label: "Third" }, { id: "d", label: "Fourth" }];
  const locks = { a: [], b: [{ follows: "a" }], c: [{ follows: "a" }, { follows: "a" }], d: [] };
  assert.equal(hostRelations(hosts, locks, "a"), "Followed by Second, Third");
  assert.equal(hostRelations(hosts, locks, "c"), "Follows First");
  assert.equal(hostRelations(hosts, locks, "d"), "");
  assert.equal(hostRelations(hosts, { ...locks, d: [{ follows: "unknown" }] }, "d"), "Follows unknown");
});
