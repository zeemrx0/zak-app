"use strict";

// Pure state of the item tree (Source > Kit > Kind > Item). No DOM. Loaded in the browser as `zak.installTree` and
// in Node as a CommonJS module, so the logic has unit tests.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.zak.installTree = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
  // An item is { id, kit, category, label, requires: [id] }, as `zak kit inventory` prints it.
  const KINDS = [
    ["rules", "Rules"],
    ["skills", "Skills"],
    ["agents", "Agents"],
  ];

  const byId = (items) => new Map(items.map((item) => [item.id, item]));

  // Every item in `explicit` plus everything it requires, transitively. IDs the kit does not list are dropped.
  // Same meaning as the kit's `closeResources`.
  function closure(explicit, items) {
    const known = byId(items);
    const out = new Set();
    const stack = [...explicit];
    while (stack.length) {
      const id = stack.pop();
      if (out.has(id) || !known.has(id)) continue;
      out.add(id);
      for (const need of known.get(id).requires || []) stack.push(need);
    }
    return out;
  }

  // Item ID -> labels of the items that keep it checked. An item is locked only when the closure of the explicit set
  // without it still holds it, so a member of a dependency cycle can be unchecked when nothing outside the cycle
  // needs it. Items nothing keeps are absent.
  function requiredBy(explicit, items) {
    const out = new Map();
    for (const id of closure(explicit, items)) {
      const rest = new Set(explicit);
      rest.delete(id);
      const keep = closure(rest, items);
      if (!keep.has(id)) continue;
      const labels = new Set();
      for (const item of items) if (keep.has(item.id) && item.id !== id && (item.requires || []).includes(id)) labels.add(item.label);
      out.set(id, [...labels].sort((a, b) => a.localeCompare(b)));
    }
    return out;
  }

  // "on" when every ID is checked, "off" when none is, else "mixed". An empty group is "off".
  function nodeState(ids, checked) {
    let on = 0;
    for (const id of ids) if (checked.has(id)) on++;
    if (on === 0) return "off";
    return on === ids.length ? "on" : "mixed";
  }

  // The click on a source, kit or kind node. A fully checked node removes all its IDs from the explicit set, and the
  // closure keeps whatever a checked item outside the node still needs. Any other node adds every unchecked ID.
  function toggleNode(explicit, ids, checked) {
    const next = new Set(explicit);
    if (ids.every((id) => checked.has(id))) for (const id of ids) next.delete(id);
    else for (const id of ids) if (!checked.has(id)) next.add(id);
    return next;
  }

  // What changes between two checked sets, sorted.
  function itemDelta(before, after) {
    const b = new Set(before);
    const a = new Set(after);
    return {
      added: [...a].filter((id) => !b.has(id)).sort(),
      removed: [...b].filter((id) => !a.has(id)).sort(),
    };
  }

  const sameSet = (x, y) => x.size === y.size && [...x].every((id) => y.has(id));

  function followSummary(sourceLabel, checkedCount, total) {
    return `Follows ${sourceLabel}. ${checkedCount} of ${total} items.`;
  }

  // Two sources can define the same kit and item IDs, so the tree keys an item as `<source>:<id>`. Source names
  // never hold a colon, so the first colon splits a key.
  const itemKey = (source, id) => `${source}:${id}`;
  const splitKey = (key) => {
    const at = String(key).indexOf(":");
    return { source: key.slice(0, at), id: key.slice(at + 1) };
  };

  // Kit > Kind > Item rows of one source. Kits keep the inventory order (`kits` is [{ id, name }]),
  // kinds go Rules, Skills, Agents, and empty kits and kinds are left out. Each node lists the keys under it.
  // Item objects are copies whose `id` is the key and whose `rawId` is the ID the kit prints.
  function buildTree(items, kits, source) {
    const named = new Map((kits || []).map((k) => [k.id, k]));
    const order = (kits || []).map((k) => k.id);
    for (const item of items) if (!order.includes(item.kit)) order.push(item.kit);
    const key = (id) => itemKey(source, id);
    return order
      .map((kit) => {
        const own = items.filter((item) => item.kit === kit);
        const extra = [...new Set(own.map((item) => item.category))].filter((c) => !KINDS.some(([k]) => k === c)).sort();
        const kinds = [...KINDS, ...extra.map((c) => [c, c.charAt(0).toUpperCase() + c.slice(1)])]
          .map(([kind, name]) => {
            const list = own
              .filter((item) => item.category === kind)
              .sort((a, b) => a.label.localeCompare(b.label))
              .map((item) => ({ ...item, id: key(item.id), rawId: item.id }));
            return { key: `kind:${source}:${kit}/${kind}`, kind, name, ids: list.map((item) => item.id), items: list };
          })
          .filter((k) => k.ids.length > 0);
        const info = named.get(kit) || {};
        return { key: `kit:${source}:${kit}`, kit, name: info.name || kit, description: info.description || "", ids: own.map((item) => key(item.id)), kinds };
      })
      .filter((k) => k.ids.length > 0);
  }

  // Source > Kit > Kind > Item rows for a host card, from `zak kit inventory` `sources`. A source that failed to
  // read has no items and is left out. Sources keep the inventory order.
  function buildSourceTree(sources) {
    return (sources || [])
      .filter((s) => !s.error)
      .map((s) => {
        const kits = buildTree(s.items || [], s.kits, s.name);
        return { key: `source:${s.name}`, source: s.name, version: s.source ? s.source.version : "", ids: kits.flatMap((k) => k.ids), kits };
      });
  }

  // Labels come from the host catalog, links from actual locks. Keep unknown IDs readable
  // when an older app inspects a lock written by a newer version.
  function hostRelations(hosts, locks, id) {
    const labels = names => [...new Set(names)].map(name => hosts.find(h => h.id === name)?.label || name).join(", ");
    const leaders = (locks[id] || []).map(lock => lock.follows).filter(Boolean);
    const followers = Object.keys(locks).filter(other => locks[other].some(lock => lock.follows === id));
    return [
      leaders.length ? `Follows ${labels(leaders)}` : "",
      followers.length ? `Followed by ${labels(followers)}` : "",
    ].filter(Boolean).join(" · ");
  }

  function hostIndex(index, key, count, columns) {
    const last = count - 1;
    switch (key) {
      case "ArrowRight": return Math.min(index + 1, last);
      case "ArrowLeft": return Math.max(0, index - 1);
      case "ArrowDown": return index + columns <= last ? index + columns : index;
      case "ArrowUp": return index >= columns ? index - columns : index;
      case "Home": return 0;
      case "End": return last;
      default: return null;
    }
  }

  // A filtered branch selects only visible descendants. Keep the original keys for expansion and focus.
  function filterTree(tree, query, filter, checked, before) {
    const term = query.trim().toLowerCase();
    if (!term && filter === "all") return tree;
    const prune = (nodes, childKey, children) => nodes.flatMap(node => {
      const visible = children(node);
      if (!visible.length) return [];
      const ids = visible.flatMap(child => child.ids || [child.id]);
      return [{ ...node, [childKey]: visible, ids }];
    });
    return prune(tree, "kits", source => prune(source.kits, "kinds", kit =>
      prune(kit.kinds, "items", kind => kind.items.filter(item => {
        if (filter === "selected" && !checked.has(item.id)) return false;
        if (filter === "changed" && checked.has(item.id) === before.has(item.id)) return false;
        return [source.source, kit.name, kind.name, item.label, item.rawId].some(value => value.toLowerCase().includes(term));
      }))
    ));
  }

  function sourceIssues(entries) {
    const byMessage = new Map();
    for (const [source, message] of entries) {
      if (!message) continue;
      if (!byMessage.has(message)) byMessage.set(message, new Set());
      byMessage.get(message).add(source);
    }
    return [...byMessage].map(([message, names]) => ({ message, names: [...names] }));
  }

  // Without a user toggle, honor mixed per-source locks. After a partial run keep the
  // explicit direction until every readable source reaches it, or the user reverts.
  function linkTarget(original, intent, other, available) {
    if (intent == null) return original;
    return intent && available ? other : null;
  }

  function linkState(sources, intent, other, available) {
    const orig = Object.values(sources).some(st => st.origLink);
    const pending = intent != null && Object.entries(sources).some(([name, st]) =>
      st.error || linkTarget(st.origLink, intent, other, available(name)) !== st.origLink);
    return { orig, on: pending ? intent : orig, intent: pending ? intent : null };
  }

  // The link flags of one apply. `items` are the sorted IDs that go with them when they must. A link to an installed
  // host sends the flag alone, so the kit copies the source lock and a kit-only source leaves no lock-only drift.
  // A host with no install needs the items, because a first install cannot run without kits or items. An unlink
  // sends the flag alone while its source is installed, because the kit then resolves through the source and keeps
  // inherited kits. Without the source, the current items go along so the kit never falls back to defaults.
  // A first install that follows a kit-only source (`sourceSaved` false) sends the source's kits, not items, so the
  // new lock does not record an item list the source lacks and the next check stays in sync.
  function linkFlags({ link, unlink, hostInstalled, sourceInstalled, sourceSaved, sourceKits, items }) {
    if (link) {
      if (hostInstalled) return { follow: link, noFollow: false, select: [], kits: [] };
      if (sourceSaved === false) return { follow: link, noFollow: false, select: [], kits: sourceKits || [] };
      return { follow: link, noFollow: false, select: items, kits: [] };
    }
    if (unlink) return { follow: null, noFollow: true, select: sourceInstalled ? [] : items, kits: [] };
    return { follow: null, noFollow: false, select: items, kits: [] };
  }

  // The `kit_run` request of one (host, source) pair. The CLI takes one source per run, so every job names its
  // source. `scope` is { kind: "global" } or { kind: "project", path }.
  function jobRequest(scope, job, dry) {
    return {
      action: job.action,
      targets: [job.host.id],
      source: job.source,
      kits: job.kits || [],
      no_kits: [],
      select: job.select || [],
      follow: job.follow || null,
      no_follow: !!job.noFollow,
      scope,
      dry_run: dry,
    };
  }

  return { hostRelations, hostIndex, linkTarget, linkState, filterTree, sourceIssues, jobRequest, linkFlags, closure, requiredBy, nodeState, toggleNode, itemDelta, followSummary, buildTree, buildSourceTree, itemKey, splitKey, sameSet };
});
