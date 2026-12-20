"use strict";

// Install pages: This Mac and each project. Reads the kit inventory and lock-driven state, shows one item tree per
// agent, checks drift, and runs install/update/uninstall through the plan sheet (dry run first, commit second).
(function () {
  const { el, icon, invoke, errText, firstLine, plural } = zak;
  const T = zak.installTree;
  const V = zak.installTreeView;

  // Only hosts supported by the CLI and Rust runner belong here. Follow is an explicit
  // capability of a particular pair, independent of the number and order of host rows.
  const HOSTS = [
    { id: "claude", label: "Claude Code", followPeer: "codex" },
    { id: "codex", label: "Codex", followPeer: "claude" },
  ];
  const hostMap = () => Object.fromEntries(HOSTS.map(h => [h.id, {}]));
  const VERBS = { install: ["Install", "Installing"], update: ["Update", "Updating"], uninstall: ["Uninstall", "Removing"], apply: ["Apply", "Applying"] };

  // location key -> { inv, invLoad, hs, links, expanded, states, busy, notes, results }
  // inv: null while unread, { error } when the read failed, else the `zak kit inventory` object.
  // hs: hs[host][source] = { explicit, origExplicit, origLink, error }. `explicit` is what the user checked, `orig*`
  // is what the lock records. The checked set is the closure of `explicit` over `requires`, inside one source.
  // links: per host { on, orig }. "Same as" is a host-level switch that acts on every source the other host has.
  // states: states[host][source], the last check of each installed pair.
  const stores = new Map();
  const checkedOnce = new Set();
  let view = null; // refs of the page currently on screen

  const KIT_PATH_HINT = /add a kit source/i;
  const LEGACY_TEXT = "This location has a tier-based install from an older zak. Uninstall it with zak 0.5.x, then install again.";

  const keyOf = (loc) => (loc.path == null ? "global" : "project:" + loc.path);
  const nameOf = (loc) => (loc.path == null ? "This Mac" : zak.baseName(loc.path));
  const hostOf = (id) => HOSTS.find((h) => h.id === id);
  const hostLabel = id => hostOf(id)?.label || id;
  const scopeOf = (loc) => (loc.path == null ? { kind: "global" } : { kind: "project", path: loc.path });
  const sorted = (set) => [...set].sort();
  const pairKey = (host, source) => `${host}|${source}`;

  function findLoc(key) {
    const I = zak.state.installs;
    if (!I) return null;
    return key === "global" ? I.global : I.projects.find((p) => p.path === key.slice(8)) || null;
  }

  function getStore(loc) {
    const key = keyOf(loc);
    let s = stores.get(key);
    if (!s) {
      s = { inv: null, invLoad: null, hs: null, links: null, host: HOSTS[0].id, expanded: new Set(), initialized: new Set(), query: "", filter: "all", filteredClosed: new Set(), states: hostMap(), busy: false, notes: [], results: [] };
      stores.set(key, s);
    }
    return s;
  }

  // ---- inventory and staged selection ----
  // Sources the kit read, and sources it could not read (listed in a banner, no tree).
  const okSources = (store) => (store.inv && !store.inv.error ? store.inv.sources.filter((s) => !s.error) : []);
  const badSources = (store) => (store.inv && !store.inv.error ? store.inv.sources.filter((s) => s.error) : []);
  const sourceOf = (store, name) => okSources(store).find((s) => s.name === name) || null;
  const itemsOf = (store, name) => (sourceOf(store, name) || { items: [] }).items;
  const closureOf = (store, name, ids) => T.closure(ids, itemsOf(store, name));
  const labelFor = (store, name, id) => {
    const item = itemsOf(store, name).find((i) => i.id === id);
    return item ? item.label : String(id).split("/").pop();
  };

  function validInventory(inv) {
    return (
      !!inv &&
      typeof inv === "object" &&
      Array.isArray(inv.sources) &&
      inv.sources.every((s) => s && typeof s.name === "string" && (s.error || (Array.isArray(s.items) && !!s.hosts && typeof s.hosts === "object")))
    );
  }

  // Adopts an inventory. A pair with staged edits keeps them (minus items the kit no longer lists). A pair with
  // none follows the lock again, so a change made outside the app shows up on the next read.
  function applyInventory(store, inv, loc) {
    const prior = store.hs;
    const priorLinks = store.links;
    store.hs = hostMap();
    store.links = {};
    for (const h of HOSTS) {
      // A temporarily unreadable source or lock carries no new selection information.
      for (const src of inv.sources) {
        const old = prior?.[h.id]?.[src.name];
        if (src.error || src.hosts[h.id]?.error) {
          if (old) {
            store.hs[h.id][src.name] = { ...old, error: src.error || src.hosts[h.id].error };
          } else {
            store.hs[h.id][src.name] = { origExplicit: new Set(), explicit: new Set(), origLink: null, error: src.error || src.hosts[h.id].error };
          }
          continue;
        }
        const known = new Set(src.items.map((i) => i.id));
        const from = src.hosts[h.id] || {};
        const origSet = new Set((from.selected || []).filter((id) => known.has(id)));
        const origLink = from.follows || null;
        const same = !old || T.sameSet(T.closure(old.explicit, src.items), T.closure(old.origExplicit, src.items));
        store.hs[h.id][src.name] = {
          origExplicit: origSet,
          origLink,
          explicit: same ? new Set(origSet) : new Set([...old.explicit].filter((id) => known.has(id))),
          error: from.error || null,
        };
      }
      store.links[h.id] = T.linkState(store.hs[h.id], priorLinks?.[h.id]?.intent, h.followPeer,
        name => !!h.followPeer && installedPair(loc, h.followPeer, name));
    }
  }

  // One read at a time per page. A second caller gets the read already in flight.
  function loadInventory(key) {
    const loc = findLoc(key);
    if (!loc) return Promise.resolve(null);
    const store = getStore(loc);
    if (store.invLoad) return store.invLoad;
    store.invLoad = invoke("kit_inventory", { scope: scopeOf(loc) })
      .then((inv) => {
        if (!validInventory(inv)) throw new Error("The kit returned an unexpected inventory.");
        store.inv = inv;
        applyInventory(store, inv, loc);
        return inv;
      })
      .catch((e) => {
        store.inv = { error: errText(e).replace(/^Error: /, "") };
        return store.inv;
      })
      .finally(() => {
        store.invLoad = null;
        if (live(key)) paint(key);
      });
    return store.invLoad;
  }

  const lockOf = (loc, host, source) => loc.hosts[host].find((l) => l.source === source) || null;
  const installedPair = (loc, host, source) => !!lockOf(loc, host, source);
  const lockSources = (loc, host) => loc.hosts[host].map((l) => l.source);
  const installedHost = (loc, host) => loc.hosts[host].length > 0;
  // A lock with no saved item list and no link records kits only. Check and Update keep sending its kits. The
  // decision reads the lock, so it holds when the inventory cannot be read.
  function kitOnlyLock(loc, host, source) {
    const lock = lockOf(loc, host, source);
    return lock && lock.saved === false && !lock.follows ? sorted(lock.kits) : null;
  }

  // The host this pair would follow after Apply, or null. A source the other host lacks is left alone.
  function pairLink(store, loc, h, source) {
    const peer = hostOf(h).followPeer;
    const original = store.hs[h][source].origLink;
    return peer ? T.linkTarget(original, store.links[h].intent, peer, installedPair(loc, peer, source)) : original;
  }

  // The checked set this pair would have after Apply, and the set its lock records now.
  const beforeSet = (store, h, source) => closureOf(store, source, store.hs[h][source].origExplicit);
  function afterSet(store, loc, h, source) {
    const st = store.hs[h][source];
    const link = pairLink(store, loc, h, source);
    if (link && link !== st.origLink) return closureOf(store, source, store.hs[link][source].origExplicit);
    if (store.links[h].on || st.origLink) return beforeSet(store, h, source);
    return closureOf(store, source, st.explicit);
  }
  function stagedPair(store, loc, h, source) {
    const st = store.hs && store.hs[h] && store.hs[h][source];
    if (!st) return false;
    const link = pairLink(store, loc, h, source);
    if (link !== st.origLink) return true;
    return !T.sameSet(afterSet(store, loc, h, source), beforeSet(store, h, source));
  }
  const readable = (store) => !!store.inv && !store.inv.error && !!store.hs;
  const stagedSources = (store, loc, h) => (readable(store) ? okSources(store).map((s) => s.name).filter((name) => stagedPair(store, loc, h, name)) : []);
  const staged = (store, loc, h) => readable(store) && stagedSources(store, loc, h).length > 0;

  // ---- reading kit_run results ----
  const hasItems = (x) => (Array.isArray(x) ? x.length > 0 : !!x && typeof x === "object" ? Object.keys(x).length > 0 : !!x);
  const isChange = (op) => !/^(unchanged|skip|skipped|keep|noop|none)$/i.test(String(op.action || ""));
  function describeItem(x) {
    if (typeof x === "string") return x;
    if (x && typeof x === "object") {
      if (x.message) return String(x.message);
      if (x.rel) return [x.rel, x.reason || x.kind].filter(Boolean).join(": ");
    }
    return JSON.stringify(x);
  }
  const listOf = (x) => (Array.isArray(x) ? x : hasItems(x) ? [x] : []).map(describeItem);

  function normAction(a) {
    const s = String(a || "").toLowerCase();
    if (/^(remove|delete|uninstall)/.test(s)) return "Remove";
    if (/^(add|create|install|new)/.test(s)) return "Add";
    if (/^(update|replace|modify|overwrite)/.test(s)) return "Update";
    return s ? s[0].toUpperCase() + s.slice(1) : "Other";
  }

  // One kit_run can return a report per host. Each report names its host in `target`. A lone report without a
  // target belongs to the host that was asked for.
  function reportsOf(res, asked) {
    const reports = res.reports || [];
    const named = reports.filter((r) => r && hostOf(r.target));
    if (named.length) return named.map((rep) => ({ host: rep.target, rep }));
    return reports.length === 1 ? [{ host: asked, rep: reports[0] }] : [];
  }
  const reportFor = (res, host, asked) => (reportsOf(res, asked || host).find((r) => r.host === host) || {}).rep || null;

  function interpretCheck(res, host) {
    const rep = reportFor(res, host);
    if (!rep) return { kind: "failed", detail: firstLine(res.stderr) || firstLine(res.stdout) || `Exit code ${res.exit_code}` };
    const problems = [...listOf(rep.conflicts), ...listOf(rep.issues)];
    if (problems.length) return { kind: "failed", detail: problems[0] };
    const n = (rep.operations || []).filter(isChange).length;
    if (rep.inSync === true) return { kind: "insync" };
    if (n > 0) return { kind: "changes", count: n };
    // Drift with no file operations: the lock itself changes (new kit version, legacy lock).
    if (rep.lockChange === true || rep.inSync === false) return { kind: "lockonly" };
    if (res.exit_code !== 0) return { kind: "failed", detail: firstLine(res.stderr) || `Exit code ${res.exit_code}` };
    return { kind: "insync" };
  }

  // ---- requests ----
  // One request is one (host, source) pair: the CLI takes one source per run.
  const request = (loc, job, dry) => T.jobRequest(scopeOf(loc), job, dry);
  const runKit = (loc, job, dry) => invoke("kit_run", { request: request(loc, job, dry) });

  // The selection part of an install or apply job for one pair. Returns a skip note instead when nothing can run.
  function selectionJob(loc, store, h, source, job) {
    const st = store.hs[h.id][source];
    const installed = installedPair(loc, h.id, source);
    job.action = installed ? "update" : "install";
    const link = pairLink(store, loc, h.id, source);
    if (link) {
      const select = sorted(store.hs[link][source].origExplicit);
      if (!select.length) return `${h.label} · ${source} skipped: ${hostLabel(link)} has no items.`;
      const lock = lockOf(loc, link, source);
      const flags = T.linkFlags({
        link,
        hostInstalled: installed,
        sourceSaved: lock ? lock.saved : undefined,
        sourceKits: lock ? sorted(lock.kits) : [],
        items: select,
      });
      job.follow = flags.follow;
      if (flags.kits.length) job.kits = flags.kits;
      if (flags.select.length) job.select = flags.select;
      job.preview = select;
    } else if (st.origLink) {
      const select = sorted(st.origExplicit);
      const flags = T.linkFlags({ unlink: true, sourceInstalled: installedPair(loc, st.origLink, source), items: select });
      job.noFollow = flags.noFollow;
      if (flags.select.length) job.select = flags.select;
    } else {
      if (!st.explicit.size) return `${h.label} · ${source} skipped: no items selected.`;
      job.select = sorted(st.explicit);
    }
    return null;
  }

  // Jobs for one toolbar or card action, one per (host, source) pair. Check and plain Update send no selection
  // flags: the kit restores the saved or followed selection. Only a kit-only lock keeps its kit flags. Install runs
  // the pairs that are not installed and have items checked. Apply runs the pairs with staged changes. Pairs that
  // follow run after the pairs they follow, and a source run already covers its followers.
  function jobsFor(kind, loc, store, only) {
    const jobs = [];
    const skipped = [];
    for (const h of HOSTS) {
      if (only && only !== h.id) continue;
      if (kind === "check" || kind === "update" || kind === "uninstall") {
        if (!installedHost(loc, h.id)) {
          if (kind !== "check") skipped.push(`${h.label} skipped: not installed.`);
          continue;
        }
        for (const source of lockSources(loc, h.id)) {
          const job = { host: h, source, action: kind };
          const kits = kind === "uninstall" ? null : kitOnlyLock(loc, h.id, source);
          if (kits) job.kits = kits;
          jobs.push(job);
        }
        continue;
      }
      if (!readable(store)) {
        skipped.push(`${h.label} skipped: the item list could not be read.`);
        continue;
      }
      for (const { name: source } of okSources(store)) {
        const installed = installedPair(loc, h.id, source);
        if (store.hs[h.id][source].error) {
          skipped.push(`${h.label} · ${source} skipped: unreadable lock.`);
          continue;
        }
        if (kind === "install" ? installed : !stagedPair(store, loc, h.id, source)) continue;
        const job = { host: h, source };
        const note = selectionJob(loc, store, h, source, job);
        if (note) {
          if (kind === "apply") skipped.push(note);
          continue;
        }
        jobs.push(job);
      }
    }
    const follower = (job) => !!job.follow || !!(store.hs && store.hs[job.host.id][job.source] && store.hs[job.host.id][job.source].origLink);
    jobs.sort((a, b) => Number(follower(a)) - Number(follower(b)));
    return { jobs, skipped };
  }

  // ---- painting ----
  const live = (key) => view && view.key === key && view.root.isConnected;

  function stateView(loc, store, h) {
    if (readable(store) && okSources(store).some(src => store.hs[h][src.name]?.error)) return { text: "Lock error", dot: "red" };
    if (!installedHost(loc, h)) return { text: "Not installed", dot: "off" };
    const subs = lockSources(loc, h).map((source) => ({ source, ...(store.states[h][source] || { kind: "idle" }) }));
    const some = (kind) => subs.filter((s) => s.kind === kind);
    if (some("checking").length) return { text: "Checking…", dot: "busy" };
    const failed = some("failed");
    if (failed.length) return { text: "Check failed", dot: "red", title: failed.map((f) => `${f.source}: ${f.detail}`).join("\n") };
    const changes = some("changes");
    if (changes.length) return { text: plural(changes.reduce((n, c) => n + c.count, 0), "change"), dot: "amber" };
    if (some("lockonly").length) return { text: "Lock update", dot: "amber", title: "No files change, but a lock file needs an update." };
    if (some("insync").length === subs.length) return { text: "In sync", dot: "green" };
    return { text: "Not checked", dot: "off" };
  }

  // Sidebar dot for a location: the worst known state across its installed hosts, or null before any check.
  function locationDot(key) {
    const loc = findLoc(key);
    if (!loc || !checkedOnce.has(key)) return null;
    const store = getStore(loc);
    if (loc.error || loc.legacy || store.inv?.error || badSources(store).length) return { dot: "red", text: "Needs attention" };
    const dots = HOSTS.map(h => stateView(loc, store, h.id)).filter(s => s.text !== "Not installed");
    if (dots.some(d => d.dot === "red")) return { dot: "red", text: "Needs attention" };
    if (HOSTS.some(h => staged(store, loc, h.id))) return { dot: "amber", text: "Staged changes" };
    if (!dots.length || dots.some((d) => d.dot === "busy" || d.dot === "off")) return null;
    const worst = dots.find((d) => d.dot === "red") || dots.find((d) => d.dot === "amber") || dots[0];
    return { dot: worst.dot, text: worst.text };
  }

  function inventoryBanner(store) {
    if (!store.inv) return [];
    if (store.inv.error) {
      const actions = KIT_PATH_HINT.test(store.inv.error)
        ? [el("button", { class: "btn", type: "button", text: "Open Kit Sources", on: { click: () => zak.select("sources") } })]
        : [el("button", { class: "btn", type: "button", text: "Try Again", disabled: store.busy, on: { click: () => runCheck(view.key) } })];
      return [zak.banner("error", `Could not read the kit items: ${store.inv.error}`, actions)];
    }
    const bad = badSources(store);
    return bad.length ? [zak.banner("error", bad.map((s) => `Could not read kit source ${s.name}: ${s.error}`),
      [el("button", { class: "btn", type: "button", text: "Open Kit Sources", on: { click: () => zak.select("sources") } })])] : [];
  }

  function paint(key) {
    if (zak.updateDots) zak.updateDots();
    if (!live(key)) return;
    const loc = findLoc(key);
    const store = getStore(loc);
    for (const h of HOSTS) {
      const r = view.rows[h.id];
      const sv = stateView(loc, store, h.id);
      r.dot.className = "dot " + sv.dot;
      r.text.textContent = sv.text;
      r.cell.title = sv.title || "";
      r.cell.className = "state " + sv.dot;
    }
    view.checkBtn.disabled = store.busy;
    const anyStaged = HOSTS.some(h => staged(store, loc, h.id));
    view.updateBtn.hidden = anyStaged || !HOSTS.some(h => installedHost(loc, h.id));
    view.updateBtn.disabled = store.busy;
    view.updateBtn.classList.toggle("primary", HOSTS.some(h => stateView(loc, store, h.id).dot === "amber"));
    view.moreBtn.disabled = store.busy;
    view.checkBtn.lastElementChild.textContent = store.busy ? "Checking…" : "Check";
    view.checkBtn.classList.toggle("checking", store.busy);
    view.notes.replaceChildren(...store.notes.map((n) => el("li", { text: n })));
    view.notes.hidden = store.notes.length === 0;
    view.results.replaceChildren(...store.results.map((r) => zak.banner(r.kind, r.text)));
    view.inventory.replaceChildren(...inventoryBanner(store));
    view.paintCards();
  }

  async function runCheck(key) {
    const loc = findLoc(key);
    if (!loc) return;
    const store = getStore(loc);
    if (store.busy) return;
    store.busy = true;
    checkedOnce.add(key);
    paint(key);
    await loadInventory(key);
    const { jobs, skipped } = jobsFor("check", loc, store, null);
    store.notes = skipped;
    store.states = hostMap();
    for (const job of jobs) store.states[job.host.id][job.source] = { kind: "checking" };
    paint(key);
    const reported = new Set();
    for (const job of jobs) {
      if (reported.has(pairKey(job.host.id, job.source))) continue;
      let ids = new Set([job.host.id]);
      try {
        const res = await runKit(loc, job, false);
        ids = new Set([job.host.id, ...reportsOf(res, job.host.id).map((r) => r.host)]);
        for (const id of ids) store.states[id][job.source] = interpretCheck(res, id);
      } catch (e) {
        store.states[job.host.id][job.source] = { kind: "failed", detail: errText(e) };
      }
      for (const id of ids) {
        reported.add(pairKey(id, job.source));
      }
      paint(key);
    }
    store.busy = false;
    paint(key);
  }

  // ---- plan sheet ----
  const opKey = (op) => `${normAction(op.action)}:${op.rel}`;
  const stripRoot = (rel, root) => (root && String(rel).startsWith(root + "/") ? String(rel).slice(root.length + 1) : String(rel));

  // Two path segments of the folder, without the host directory: skills/<name>/.
  function folderKey(rel) {
    const parts = rel.split("/").filter(Boolean);
    if (parts[0] === ".claude" || parts[0] === ".codex") parts.shift();
    const dirs = parts.slice(0, -1).slice(0, 2);
    return dirs.length ? dirs.join("/") + "/" : "(root)";
  }

  function groupNode(label, rels, cls, openAll) {
    const g = el("div", { class: "plan-group" + (cls ? " " + cls : "") });
    g.append(el("div", { class: "plan-action" }, el("span", { text: label }), el("span", { class: "count", text: plural(rels.length, "file") })));
    const folders = new Map();
    for (const rel of rels) {
      const key = folderKey(rel);
      if (!folders.has(key)) folders.set(key, []);
      folders.get(key).push(rel);
    }
    for (const [folder, files] of [...folders.entries()].sort((x, y) => x[0].localeCompare(y[0]))) {
      const d = el("details", { class: "plan-folder" });
      d.open = openAll || files.length <= 6;
      d.append(
        el("summary", {}, el("span", { class: "mono", text: folder }), el("span", { class: "count", text: String(files.length) })),
        el("ul", { class: "files mono" }, ...files.sort().map((f) => el("li", { text: f })))
      );
      g.append(d);
    }
    return g;
  }

  // "Items: −z-foo, +z-bar", removals first and in red.
  function itemsLine(store, source, delta) {
    const p = el("p", { class: "plan-line" }, el("span", { class: "muted", text: "Items: " }));
    const entries = [...delta.removed.map((id) => ({ id, removed: true })), ...delta.added.map((id) => ({ id, removed: false }))];
    entries.forEach((it, i) => {
      if (i) p.append(", ");
      p.append(el("span", { class: it.removed ? "bad" : "", text: (it.removed ? "−" : "+") + labelFor(store, source, it.id) }));
    });
    return p;
  }

  // The item and link lines of one plan section. A follower section reached through its source uses the source's
  // request.
  function sectionLines(store, p) {
    const out = [];
    const job = p.job;
    const after = job && (job.preview || job.select);
    if (after && store.hs && store.hs[p.host.id][p.source]) {
      const delta = T.itemDelta(beforeSet(store, p.host.id, p.source), closureOf(store, p.source, after));
      if (delta.added.length || delta.removed.length) out.push(itemsLine(store, p.source, delta));
    }
    if (job && job.follow && p.host.id === job.host.id) out.push(el("p", { class: "plan-line", text: `Follows ${hostLabel(job.follow)}.` }));
    else if (job && job.noFollow && p.host.id === job.host.id) {
      const was = store.hs && store.hs[p.host.id][p.source] && store.hs[p.host.id][p.source].origLink;
      out.push(el("p", { class: "plan-line", text: was ? `Stops following ${hostLabel(was)}. Installed files stay.` : "Stops following." }));
    } else if (job && p.host.id !== job.host.id) out.push(el("p", { class: "plan-line", text: `Follows ${job.host.label}.` }));
    return out;
  }

  const OUTCOME_LABELS = { done: ["Done", "ok"], failed: ["Failed", "bad"], skipped: ["Not run", ""] };

  function planNode(store, plans, skipped, outcomes) {
    const root = el("div", { class: "plan" });
    for (const s of skipped) root.append(el("p", { class: "plan-note", text: s }));
    const rank = (p) => HOSTS.indexOf(p.host);
    const ordered = [...plans].sort((x, y) => rank(x) - rank(y) || x.source.localeCompare(y.source));
    for (const p of ordered) {
      const section = el("section", { class: "plan-host" });
      const head = el("div", { class: "plan-host-head" }, el("h3", { text: `${p.host.label} · ${p.source}` }));
      section.append(head);
      const outcome = outcomes[pairKey(p.host.id, p.source)];
      if (outcome) {
        const [text, cls] = OUTCOME_LABELS[outcome.kind];
        head.append(el("span", { class: "count " + cls, text }));
      }
      for (const line of sectionLines(store, p)) section.append(line);
      if (outcome && outcome.detail) section.append(el("p", { class: "plan-error", text: outcome.detail }));
      if (p.error) {
        if (!outcome) head.append(el("span", { class: "count bad", text: "Failed" }));
        section.append(el("p", { class: "plan-error", text: p.error }));
        root.append(section);
        continue;
      }
      const problems = planProblems(p);
      if (!outcome) head.append(el("span", { class: "count", text: p.ops.length ? plural(p.ops.length, "file") : p.lockOnly ? "Lock update" : p.kept.length ? "Nothing to remove" : "No changes" }));
      if (problems.length) section.append(el("ul", { class: "plan-problems" }, ...problems.map((m) => el("li", { text: m }))));
      if (p.warnings.length) section.append(el("ul", { class: "plan-warnings" }, ...p.warnings.map((m) => el("li", { text: m }))));
      const groups = new Map();
      for (const op of p.ops) {
        const a = normAction(op.action);
        if (!groups.has(a)) groups.set(a, []);
        groups.get(a).push(stripRoot(op.rel, p.root));
      }
      const order = (a) => ["Remove", "Add", "Update"].indexOf(a) + 1 || 9;
      const byAction = [...groups.entries()].sort((x, y) => order(x[0]) - order(y[0]) || x[0].localeCompare(y[0]));
      for (const [action, rels] of byAction) section.append(groupNode(action, rels, action === "Remove" ? "remove" : "", action === "Remove"));
      if (p.kept.length) {
        section.append(groupNode("Kept (edited)", p.kept.map((r) => stripRoot(r, p.root)), "keep", false));
        section.append(el("p", { class: "plan-note", text: "Edited files stay in place. Only unedited kit files are removed." }));
      }
      root.append(section);
    }
    return root;
  }

  function planProblems(p) {
    const out = [];
    const res = p.res;
    if (res.exit_code !== 0) out.push(`The dry run exited with code ${res.exit_code}. ${firstLine(res.stderr) || firstLine(res.stdout)}`.trim());
    if (!p.rep) out.push("The dry run returned no report.");
    for (const m of p.problems) out.push(m);
    return out;
  }

  // Reads each section's dry-run report. Uninstall keeps edited files as conflicts: they are shown as kept, not
  // as blockers. Every other conflict or issue blocks the commit, and so does a non-zero exit code.
  function summarize(plans, action, loc) {
    let total = 0;
    let removes = 0;
    let kept = 0;
    let lockOnly = 0;
    let blocked = false;
    for (const p of plans) {
      if (p.error) {
        blocked = true;
        continue;
      }
      const rep = p.rep;
      const lock = lockOf(loc, p.host.id, p.source);
      p.root = rep && rep.destination ? String(rep.destination) : lock ? String(lock.lock_path).replace(/\/[^/]*$/, "") : "";
      p.ops = rep ? (rep.operations || []).filter(isChange) : [];
      const conflicts = rep ? listOf(rep.conflicts) : [];
      const issues = rep ? listOf(rep.issues).map((m) => "Issue: " + m) : [];
      p.warnings = rep ? listOf(rep.warnings) : [];
      p.kept = action === "uninstall" ? (rep ? (rep.conflicts || []).map((c) => String(c.rel || describeItem(c))) : []) : [];
      p.problems = action === "uninstall" ? issues : [...conflicts.map((m) => "Conflict: " + m), ...issues];
      p.lockOnly = !!rep && rep.lockChange === true && p.ops.length === 0;
      if (p.res.exit_code !== 0 || !rep || p.problems.length) blocked = true;
      total += p.ops.length;
      removes += p.ops.filter((o) => normAction(o.action) === "Remove").length;
      kept += p.kept.length;
      if (p.lockOnly) lockOnly++;
    }
    let confirm;
    if (blocked) confirm = { label: "Cannot continue", disabled: true };
    else if (total === 0 && lockOnly > 0) confirm = { label: action === "uninstall" ? "Remove lock file" : "Update lock file" };
    else if (total === 0) confirm = { label: "Nothing to change", disabled: true };
    else if (action === "uninstall" || removes === total) confirm = { label: `Remove ${plural(total, "file")}`, danger: true };
    else if (removes > 0) confirm = { label: `${VERBS[action][0]} ${plural(total - removes, "file")}, remove ${removes}`, danger: true };
    else confirm = { label: `${VERBS[action][0]} ${plural(total, "file")}` };
    return { total, removes, kept, blocked, confirm };
  }

  // Judges one real (non-dry) run across every report it returned. Uninstall exit 2 with only kept files is a
  // finished removal. `bad` lists the hosts whose own report holds a problem.
  function judgeRun(res, action, asked) {
    const entries = reportsOf(res, asked);
    const kept = [];
    const bad = [];
    let detail = "";
    for (const { host, rep } of entries) {
      const issues = listOf(rep.issues);
      const conflicts = listOf(rep.conflicts);
      if (action === "uninstall" && res.exit_code === 2 && issues.length === 0 && conflicts.length > 0) {
        kept.push({ host, count: conflicts.length });
        continue;
      }
      if (issues.length || conflicts.length) {
        bad.push(host);
        if (!detail) detail = `${hostOf(host).label}: ${issues[0] || conflicts[0]}`;
      }
    }
    const finishedRemoval = action === "uninstall" && res.exit_code === 2 && entries.length > 0 && bad.length === 0;
    if (!entries.length || bad.length || (res.exit_code !== 0 && !finishedRemoval)) {
      return { ok: false, bad, entries, detail: detail || firstLine(res.stderr) || firstLine(res.stdout) || "exit code " + res.exit_code };
    }
    return { ok: true, bad, kept, entries };
  }

  // Files whose action differs between the plan and what the real run did (a release may have changed between).
  function driftCount(plan, rep) {
    const planned = new Set(plan.ops.map(opKey));
    const applied = new Set(((rep && rep.operations) || []).filter(isChange).map(opKey));
    let n = 0;
    for (const k of planned) if (!applied.has(k)) n++;
    for (const k of applied) if (!planned.has(k)) n++;
    return n;
  }

  // The plan sections one job produced: one per report, so a run lists the host and each follower. All belong
  // to the job's source.
  function sectionsOf(job, res) {
    const entries = reportsOf(res, job.host.id);
    if (!entries.length) return [{ host: job.host, source: job.source, job, res, rep: null }];
    return entries.map((e) => ({ host: hostOf(e.host), source: job.source, job, res, rep: e.rep }));
  }

  // The kit reports one digest per source. They join into one value so any source change shows.
  const digestOf = (inv) => (inv && !inv.error ? inv.sources.map((s) => `${s.name}=${s.digest || ""}`).join(",") : null);

  async function openPlan(kind, key, only) {
    const loc = findLoc(key);
    if (!loc) return;
    const store = getStore(loc);
    if (store.busy) return;
    const openingHost = store.host;
    const fromToolbar = kind === "update" && !only && !view.updateBtn.hidden;
    const { jobs, skipped } = jobsFor(kind, loc, store, only || null);
    if (kind === "update" && HOSTS.some(h => staged(store, loc, h.id))) {
      skipped.unshift("This update uses the saved selection. Staged items stay in your draft.");
    }
    store.busy = true;
    store.results = [];
    paint(key);
    let touched = false;
    let plans = [];
    let outcomes = {};

    async function planAll() {
      plans = [];
      outcomes = {};
      ctl.setContent(el("p", { class: "loading", text: jobs.length ? "Planning changes…" : "Nothing to plan." }));
      ctl.setConfirm({ label: "Planning…", disabled: true });
      ctl.setStatus("");
      // The tree must equal what installs. Read the kit again and stop when its items changed under the page.
      if (jobs.some((j) => j.select || j.follow)) {
        const before = digestOf(store.inv);
        const inv = await loadInventory(key);
        if (!inv || inv.error) {
          ctl.setContent(planNode(store, [], skipped, outcomes));
          ctl.setConfirm({ label: "Cannot continue", disabled: true });
          ctl.setStatus(`Could not read the kit items: ${inv ? inv.error : "no location"}`, "error");
          return;
        }
        if (digestOf(inv) !== before) {
          ctl.setContent(planNode(store, [], skipped, outcomes));
          ctl.setConfirm({ label: "Cannot continue", disabled: true });
          ctl.setStatus("The kit changed after this page loaded. Review the tree, then apply again.", "error");
          return;
        }
      }
      const reported = new Set();
      for (const job of jobs) {
        if (reported.has(pairKey(job.host.id, job.source))) continue;
        try {
          const res = await runKit(loc, job, true);
          const sections = sectionsOf(job, res);
          for (const s of sections) reported.add(pairKey(s.host.id, s.source));
          plans.push(...sections);
        } catch (e) {
          plans.push({ host: job.host, source: job.source, job, error: errText(e) });
        }
      }
      const sum = summarize(plans, kind, loc);
      ctl.setContent(planNode(store, plans, skipped, outcomes));
      ctl.setConfirm(sum.confirm);
      if (sum.blocked) ctl.setStatus("Fix the problems listed above, then plan again. Nothing was changed.", "error");
      else if (sum.removes > 0 || sum.kept > 0) {
        const parts = [];
        if (sum.removes > 0) parts.push(`${plural(sum.removes, "file")} will be removed.`);
        if (sum.kept > 0) parts.push(`${plural(sum.kept, "edited file")} will be kept.`);
        ctl.setStatus(parts.join(" "), sum.removes > 0 ? "danger" : "warn");
      }
    }

    async function commit(c) {
      outcomes = {};
      for (const p of plans) outcomes[pairKey(p.host.id, p.source)] = { kind: "skipped" };
      const runnable = [];
      for (const p of plans) if (!p.error && !runnable.includes(p.job)) runnable.push(p.job);
      let failure = null;
      for (let i = 0; i < runnable.length && !failure; i++) {
        const job = runnable[i];
        const own = pairKey(job.host.id, job.source);
        c.setStatus(`${VERBS[kind][1]} ${job.host.label} · ${job.source} (${i + 1} of ${runnable.length})…`);
        touched = true;
        try {
          const res = await runKit(loc, job, false);
          const j = judgeRun(res, kind, job.host.id);
          for (const e of j.entries) outcomes[pairKey(e.host, job.source)] = { kind: j.bad.includes(e.host) ? "failed" : j.ok ? "done" : "skipped" };
          if (!j.ok) {
            if (!j.entries.some((e) => e.host === job.host.id) || !j.bad.length) outcomes[own] = { kind: "failed" };
            throw new Error(j.detail);
          }
          for (const k of j.kept) store.results.push({ kind: "warn", text: `${hostOf(k.host).label} · ${job.source}: finished with ${plural(k.count, "edited file")} kept. Remove them by hand if you want them gone.` });
          for (const e of j.entries) {
            const plan = plans.find((p) => p.job === job && p.host.id === e.host);
            const drift = plan ? driftCount(plan, e.rep) : 0;
            if (drift > 0) {
              store.results.push({ kind: "warn", text: `${hostOf(e.host).label} · ${job.source}: the applied changes differ from the plan in ${plural(drift, "file")}. The kit release may have changed after the preview. The page is checking again.` });
            }
          }
        } catch (e) {
          failure = `${job.host.label} · ${job.source}: ${errText(e).replace(/^Error: /, "")}`;
          if (outcomes[own].kind === "skipped") outcomes[own] = { kind: "failed" };
        }
      }
      if (!failure) return undefined;
      // Some hosts may already have changed, so the plan on screen is stale. Only a new dry run can continue.
      c.setContent(planNode(store, plans, skipped, outcomes));
      c.setStatus(failure, "error");
      c.setConfirm({ label: "Plan Again", run: async () => (await planAll(), { stay: true }) });
      c.setCancelLabel("Close");
      return { stay: true };
    }

    const ctl = zak.sheet({
      title: kind === "apply" ? `Review ${hostOf(only).label} changes · ${nameOf(loc)}` : `${VERBS[kind][0]} kit on ${nameOf(loc)}`,
      subtitle: loc.path || "Global install",
      subtitleMono: loc.path != null,
      content: el("p", { class: "loading", text: "Planning changes…" }),
      confirm: { label: "Planning…", disabled: true },
      onConfirm: commit,
    });
    await planAll();

    await ctl.done;
    store.busy = false;
    if (touched) {
      // Only discard the drafts that actually ran. Other hosts and projects may still be staged.
      for (const job of jobs) {
        if (!["apply", "install"].includes(kind) || outcomes[pairKey(job.host.id, job.source)]?.kind !== "done") continue;
        delete store.hs[job.host.id][job.source];
      }
      store.inv = null;
      await zak.refreshInstalls();
      await runCheck(key);
    } else {
      paint(key);
    }
    if (!live(key) || store.host !== openingHost || document.querySelector("dialog[open]")) return;
    const trigger = kind === "apply" ? view.root.querySelector("[data-review]") : fromToolbar ? view.updateBtn : view.moreBtn;
    if (trigger && !trigger.disabled && !trigger.hidden) trigger.focus();
    else view.root.querySelector('.host-option[aria-pressed="true"]')?.focus();
  }

  // ---- page ----
  function lockDirs(loc) {
    const dirs = HOSTS.flatMap((h) => loc.hosts[h.id]).map((l) => String(l.lock_path).replace(/\/[^/]*$/, ""));
    if (dirs.length) return [...new Set(dirs)].join(" · ");
    return loc.path == null ? "~/.claude · ~/.codex" : loc.path;
  }

  // What one host would change across its sources: "Install 3 items. Remove 1 item. Follow Claude Code."
  function changeInfo(store, loc, h) {
    let added = 0;
    let removed = 0;
    const link = [];
    const unlink = [];
    for (const source of stagedSources(store, loc, h)) {
      const st = store.hs[h][source];
      const delta = T.itemDelta(beforeSet(store, h, source), afterSet(store, loc, h, source));
      added += delta.added.length;
      removed += delta.removed.length;
      const target = pairLink(store, loc, h, source);
      if (target && target !== st.origLink) link.push(hostLabel(target));
      else if (!target && st.origLink) unlink.push(hostLabel(st.origLink));
    }
    const parts = [];
    if (added) parts.push(`Install ${plural(added, "item")}.`);
    if (removed) parts.push(`Remove ${plural(removed, "item")}.`);
    if (link.length) parts.push(`Follow ${[...new Set(link)].join(", ")}.`);
    if (unlink.length) parts.push(`Stop following ${[...new Set(unlink)].join(", ")}.`);
    return { text: parts.join(" "), n: added + removed + link.length + unlink.length };
  }

  // Health summaries remain independent of the one host draft under review.
  function agentCards(loc, store, key, rows) {
    const grid = el("div", { class: "agents" });
    const { node: selector, cards } = V.hostSelector(HOSTS, store.host, id => {
      store.host = id;
      store.filteredClosed.clear();
      paintCards();
      body.scrollTop = 0;
    });
    for (const card of cards) rows[card.h.id] = card;
    const title = el("h2", { id: "host-items" });
    const body = el("div", { class: "agent-body" });
    const summary = el("p", { class: "agent-summary", role: "status" });
    const actions = el("div", { class: "agent-actions" });
    const search = el("input", { type: "search", class: "field search", placeholder: "Search items", "aria-label": "Search kit items", value: store.query, spellcheck: "false" });
    const filter = el("select", { class: "field tree-filter", "aria-label": "Filter kit items" },
      ...[["all", "All items"], ["selected", "Selected"], ["changed", "Staged"]].map(([value, text]) => el("option", { value, text })));
    filter.value = store.filter;
    const expand = el("button", { class: "icon-btn", type: "button" });
    const tools = el("div", { class: "tree-tools" }, el("span", { class: "search-wrap" }, icon("search"), search), filter, expand);
    function applyFilter() {
      store.query = search.value;
      store.filter = filter.value;
      store.filteredClosed.clear();
      paintCards();
      body.scrollTop = 0;
    }
    search.addEventListener("input", applyFilter);
    filter.addEventListener("change", applyFilter);
    const filtering = () => !!store.query.trim() || store.filter !== "all";
    const footer = el("div", { class: "agent-foot" }, summary, actions);
    const panel = el("section", { class: "group agent-panel", id: "host-editor", "aria-labelledby": "host-items" },
      el("div", { class: "agent-head" }, title, tools), body, footer);
    grid.append(selector, panel);

    const treeCache = { inv: null, tree: null };
    function treeFor(inv) {
      if (treeCache.inv !== inv) {
        treeCache.inv = inv;
        treeCache.tree = T.buildSourceTree(inv.sources);
        for (const h of HOSTS) for (const source of treeCache.tree) {
          const node = treeCache.tree.length > 1 ? source : source.kits[0];
          const id = node && `${h.id}|${node.key}`;
          if (id && !store.initialized.has(id)) {
            store.expanded.add(id);
            store.initialized.add(id);
          }
        }
      }
      return treeCache.tree;
    }

    // Combined view of a host's sources: keys are `<source>:<id>`.
    function keyed(sets) {
      const out = new Set();
      for (const [source, ids] of sets) for (const id of ids) out.add(T.itemKey(source, id));
      return out;
    }
    const checkedKeys = (h) => keyed(okSources(store).map((s) => [s.name, closureOf(store, s.name, store.hs[h.id][s.name].explicit)]));
    const beforeKeys = (h) => keyed(okSources(store).map((s) => [s.name, beforeSet(store, h.id, s.name)]));
    function lockedKeys(h) {
      const out = new Map();
      for (const s of okSources(store)) for (const [id, labels] of T.requiredBy(store.hs[h.id][s.name].explicit, s.items)) out.set(T.itemKey(s.name, id), labels);
      return out;
    }

    function setItem(h, itemKey, on) {
      const { source, id } = T.splitKey(itemKey);
      const st = store.hs[h.id][source];
      if (on) st.explicit.add(id);
      else st.explicit.delete(id);
      paint(key);
    }
    // A source, kit or kind node lies inside one source.
    function setNode(h, keys) {
      if (!keys.length) return;
      const { source } = T.splitKey(keys[0]);
      const st = store.hs[h.id][source];
      st.explicit = T.toggleNode(st.explicit, keys.map((k) => T.splitKey(k).id), closureOf(store, source, st.explicit));
      paint(key);
    }
    function setExpanded(h, nodeKey) {
      const k = `${h.id}|${nodeKey}`;
      const list = filtering() ? store.filteredClosed : store.expanded;
      if (list.has(k)) list.delete(k);
      else list.add(k);
      paint(key);
    }
    function setLink(h, on) {
      const link = store.links[h.id];
      link.on = on;
      link.intent = on === link.orig ? null : on;
      paint(key);
    }
    function revert(h) {
      store.links[h.id].on = store.links[h.id].orig;
      store.links[h.id].intent = null;
      for (const st of Object.values(store.hs[h.id])) st.explicit = new Set(st.origExplicit);
      paint(key);
    }

    // Why the "Same as" switch is off for this host, or "" when it works.
    function linkBlock(h, other) {
      if (!installedHost(loc, other.id)) return `Install ${other.label} first.`;
      if (store.links[other.id].on || loc.hosts[other.id].some(l => l.follows === h.id) || Object.values(store.hs[other.id]).some((st) => st.origLink === h.id)) return `${other.label} follows this agent.`;
      if (Object.values(store.hs[other.id]).some(st => st.error)) return `Check the ${other.label} locks first.`;
      return "";
    }

    function diagnostics(h) {
      const issues = T.sourceIssues([
        ...Object.entries(store.states[h.id]).filter(([, state]) => state.kind === "failed").map(([source, state]) => [source, state.detail]),
        ...okSources(store).map(src => [src.name, store.hs[h.id][src.name].error]),
      ]);
      if (!issues.length) return null;
      const legacy = issues.some(i => /tier-based/i.test(i.message));
      const symlink = issues.some(i => /refusing symlink/i.test(i.message));
      const message = symlink ? `A ${h.label} lock is a symbolic link. Check the host folder and use the original kit location.`
        : legacy ? "This host has an older install. Remove it with zak 0.5.x, then install again."
        : issues.length === 1 ? firstLine(issues[0].message) : `Check failed for ${h.label}. Review the source errors before retrying.`;
      const details = el("details", { class: "diagnostics" }, el("summary", { text: "Source details" }),
        ...issues.map(i => el("p", {}, el("strong", { text: i.names.join(", ") }), el("span", { class: "mono block", text: i.message }))));
      details.open = store.details === h.id;
      details.addEventListener("toggle", () => { if (details.isConnected) store.details = details.open ? h.id : null; });
      return el("div", { class: "host-error", role: "status" }, el("p", { text: message }), details);
    }

    function paintBody(h) {
      const inv = store.inv;
      tools.hidden = true;
      if (!inv) return [el("p", { class: "loading card-note", text: "Reading items…" })];
      if (inv.error) return [el("p", { class: "muted card-note", text: "Items are unavailable. You can still check saved installs." })];
      const catalog = treeFor(inv);
      if (!catalog.some(source => source.ids.length)) return [
        el("div", { class: "empty" }, el("h2", { text: "No kit items available" }), el("p", { class: "help", text: "Choose a local kit folder to see its rules, skills and agents." }),
          el("button", { class: "btn", type: "button", text: "Open Kit Sources", on: { click: () => zak.select("sources") } }))];
      if (okSources(store).some(s => store.hs[h.id][s.name].error)) return [];
      const other = hostOf(h.followPeer);
      const leaders = [...new Set(Object.values(store.hs[h.id]).map(st => st.origLink).filter(Boolean))];
      const canFollow = other && leaders.every(id => id === other.id);
      const nodes = [];
      if (canFollow) {
        const reason = linkBlock(h, other);
        if (!reason.includes("follows this agent")) nodes.push(
          V.linkRow({ hostId: h.id, otherLabel: other.label, on: store.links[h.id].on, disabled: store.busy || !!reason || loc.legacy, reason, onChange: (on) => setLink(h, on) })
        );
      }
      if (store.links[h.id].on) {
        let count = 0;
        let total = 0;
        for (const s of okSources(store)) {
          total += s.items.length;
          count += afterSet(store, loc, h.id, s.name).size;
        }
        const names = leaders.length ? leaders.map(hostLabel).join(", ") : other.label;
        nodes.push(V.summary(T.followSummary(names, count, total)));
        return nodes;
      }
      const checked = checkedKeys(h);
      const before = beforeKeys(h);
      const unlinking = store.links[h.id].orig;
      tools.hidden = false;
      const tree = T.filterTree(catalog, store.query, store.filter, checked, before);
      const isExpanded = k => filtering() ? !store.filteredClosed.has(`${h.id}|${k}`) : store.expanded.has(`${h.id}|${k}`);
      const nodesInTree = tree.flatMap(s => [
        ...(catalog.length > 1 ? [s.key] : []),
        ...s.kits.flatMap(k => [...(catalog.length === 1 || s.kits.length > 1 ? [k.key] : []), ...k.kinds.map(kind => kind.key)]),
      ]);
      const collapse = nodesInTree.every(isExpanded);
      expand.disabled = !nodesInTree.length;
      expand.title = collapse ? "Collapse all" : "Expand all";
      expand.setAttribute("aria-label", expand.title);
      expand.replaceChildren(icon(collapse ? "collapse" : "expand"));
      expand.onclick = () => {
        const list = filtering() ? store.filteredClosed : store.expanded;
        for (const k of nodesInTree) {
          if (collapse === filtering()) list.add(`${h.id}|${k}`);
          else list.delete(`${h.id}|${k}`);
        }
        paintCards();
      };
      if (!tree.length) {
        nodes.push(el("div", { class: "empty" }, el("h2", { text: "No matching items" }),
          el("button", { class: "btn", type: "button", text: "Clear Filters", on: { click: () => { search.value = ""; filter.value = "all"; applyFilter(); search.focus(); } } })));
        return nodes;
      }
      if (filtering()) nodes.push(el("p", { class: "filter-hint", text: "Group checkboxes affect matching items only. Required items are included automatically." }));
      nodes.push(
        V.tree({
          hostId: h.id,
          hostLabel: h.label,
          tree,
          showSources: catalog.length > 1,
          multiKit: new Set(catalog.filter(s => s.kits.length > 1).map(s => s.source)),
          sourceStates: store.states[h.id],
          checked,
          locked: lockedKeys(h),
          changed: (id) => checked.has(id) !== before.has(id),
          expanded: { has: isExpanded },
          disabled: store.busy || unlinking || loc.legacy,
          reason: loc.legacy ? "Uninstall the older install first." : unlinking ? "Review the unlink before editing individual items." : "",
          onItem: (id, on) => setItem(h, id, on),
          onNode: (ids) => setNode(h, ids),
          onExpand: (k) => setExpanded(h, k),
        })
      );
      return nodes;
    }

    function paintFoot(c) {
      const { h } = c;
      const locks = loc.hosts[h.id];
      const ready = readable(store) && okSources(store).every((s) => !store.hs[h.id][s.name].error);
      c.summary.parentElement.hidden = false;
      if (ready && staged(store, loc, h.id)) {
        const info = changeInfo(store, loc, h.id);
        const emptied = stagedSources(store, loc, h.id).filter((source) => {
          const st = store.hs[h.id][source];
          return installedPair(loc, h.id, source) && !pairLink(store, loc, h.id, source) && !store.links[h.id].on && !st.origLink && closureOf(store, source, st.explicit).size === 0;
        });
        c.summary.className = "agent-summary" + (emptied.length ? " bad" : "");
        c.summary.textContent = emptied.length ? `Select at least one item from ${emptied.join(", ")}. Use Uninstall… under More to remove the kit.` : h.label + " · " + info.text;
        c.actions.replaceChildren(
          el("button", { class: "btn", type: "button", text: "Revert", disabled: store.busy, on: { click: () => revert(h) } }),
          el("button", { class: "btn primary", "data-review": true, type: "button", text: `Review ${plural(info.n, "Change")}…`, disabled: store.busy || emptied.length > 0 || loc.legacy, on: { click: () => openPlan("apply", key, h.id) } })
        );
        return;
      }
      c.summary.className = "agent-summary muted";
      if (ready && locks.length && store.links[h.id].on && body.querySelector(".switch")) c.summary.textContent = "Turn off Follow to choose items independently.";
      else if (ready && !tools.hidden) c.summary.textContent = "Select items to stage changes. Review the file plan before applying.";
      else c.summary.parentElement.hidden = true;
      c.actions.replaceChildren();
    }

    function paintCards() {
      const focused = grid.contains(document.activeElement) ? document.activeElement.getAttribute("data-focus") : null;
      for (const c of cards) {
        const id = c.h.id;
        const locks = loc.hosts[id];
        const versions = [...new Set(locks.map(l => l.kit_version).filter(Boolean))];
        const known = readable(store) && locks.every(lock => store.hs[id][lock.source] && !store.hs[id][lock.source].error);
        const count = known ? okSources(store).reduce((n, src) => n + beforeSet(store, id, src.name).size, 0) : 0;
        const details = [
          locks.length ? plural(locks.reduce((n, l) => n + l.kits.length, 0), "kit") : "Choose items to install",
          locks.length && known ? plural(count, "item") : "",
          versions.join(", "),
          T.hostRelations(HOSTS, loc.hosts, id),
        ].filter(Boolean).join(" · ");
        c.subtitle.textContent = c.subtitle.title = details;
        c.pending.hidden = !staged(store, loc, id);
        c.pending.textContent = c.pending.hidden ? "" : `${changeInfo(store, loc, id).n} staged`;
        c.button.title = [c.h.label, c.text.textContent, details, c.pending.textContent].filter(Boolean).join(" · ");
      }
      const h = hostOf(store.host);
      title.textContent = title.title = h.label + " items";
      const issue = diagnostics(h);
      body.replaceChildren(...(issue ? [issue] : []), ...paintBody(h));
      paintFoot({ h, summary, actions });
      V.restoreFocus(grid, focused);
    }

    paintCards();
    return { node: grid, paintCards };
  }

  function render(container, key) {
    container.replaceChildren();
    const I = zak.state.installs;
    if (!I) {
      const retry = el("button", { class: "btn", type: "button", text: "Try Again", on: { click: () => zak.refreshInstalls() } });
      container.append(
        el("div", { class: "toolbar", "data-tauri-drag-region": true }, el("div", { class: "titles" }, el("h1", { text: "This Mac" }))),
        zak.state.installsError
          ? el("div", { class: "empty" }, el("h2", { text: "Could not read installs" }), el("p", { text: zak.state.installsError }), retry)
          : el("div", { class: "empty" }, el("p", { class: "loading", text: "Reading lock files…" }))
      );
      view = null;
      return;
    }
    const loc = findLoc(key);
    if (!loc) {
      container.append(el("div", { class: "empty" }, el("h2", { text: "Project not found" }), el("p", { text: "It is no longer in the project list." })));
      view = null;
      return;
    }
    if (zak.cliInstall.missing()) {
      container.append(
        el("div", { class: "toolbar", "data-tauri-drag-region": true }, el("div", { class: "titles", "data-tauri-drag-region": true }, el("h1", { text: nameOf(loc) }))),
        zak.cliInstall.emptyState()
      );
      view = null;
      return;
    }
    const store = getStore(loc);
    const rows = {};
    const agents = agentCards(loc, store, key, rows);

    const checkBtn = el("button", { class: "btn", type: "button", title: "Check all hosts for changes", on: { click: () => runCheck(key) } }, icon("refresh"), el("span", { text: "Check" }));
    const updateBtn = el("button", { class: "btn", type: "button", text: "Review Updates…", title: "Update saved items across all installed hosts", on: { click: () => openPlan("update", key) } });
    const moreBtn = el("button", { class: "btn", type: "button" }, el("span", { text: "More" }), icon("chevron"));
    zak.attachMenu(moreBtn, () => [
      ...(HOSTS.some(h => staged(store, loc, h.id)) ? [{ label: "Update Saved Items…", disabled: !HOSTS.some(h => installedHost(loc, h.id)), onSelect: () => openPlan("update", key) }] : []),
      { label: "Install…", onSelect: () => openPlan("install", key), disabled: loc.legacy || !jobsFor("install", loc, store).jobs.length },
      ...HOSTS.map((h) => ({ label: `Update ${h.label}…`, disabled: !installedHost(loc, h.id), onSelect: () => openPlan("update", key, h.id) })),
      { label: "Uninstall…", disabled: !HOSTS.some(h => installedHost(loc, h.id)), onSelect: () => openPlan("uninstall", key), danger: true },
      ...(loc.path != null ? [{ separator: true }, { label: "Remove from List…", onSelect: () => removeProject(loc) }] : []),
    ]);

    const toolbar = el(
      "div",
      { class: "toolbar", "data-tauri-drag-region": true },
      el("div", { class: "titles", "data-tauri-drag-region": true }, el("h1", { class: "location-title", title: nameOf(loc) }, el("span", { class: "location-name", text: nameOf(loc) }), el("span", { class: "scope-label", text: loc.path == null ? "Global" : "Project" })),
        el("p", { class: "sub mono", text: loc.path || lockDirs(loc), title: lockDirs(loc) })),
      el("div", { class: "actions" }, checkBtn, el("div", { class: "menu-wrap" }, moreBtn), updateBtn)
    );

    const notes = el("ul", { class: "notes", "aria-live": "polite", hidden: true });
    const results = el("div", { class: "results", "aria-live": "polite" });
    const inventory = el("div", { class: "results", "aria-live": "polite" });
    const bodyEl = el("div", { class: "page-body install-page" });
    const messages = el("div", { class: "install-notices" });
    if (loc.error) messages.append(el("details", { class: "diagnostics location-error" },
      el("summary", { text: "Some lock files could not be read. Installed counts may be incomplete." }),
      el("p", { class: "mono", text: loc.error })));
    if (loc.legacy) messages.append(zak.banner("error", LEGACY_TEXT));
    messages.append(results, inventory, notes);
    bodyEl.append(messages, agents.node);
    container.append(toolbar, bodyEl);

    view = { key, root: container, rows, checkBtn, updateBtn, moreBtn, notes, results, inventory, paintCards: agents.paintCards };
    paint(key);
    // A page open reads the kit items again. The first open does it as part of Check.
    if (!checkedOnce.has(key)) runCheck(key);
    else if (!store.busy) loadInventory(key);
  }

  function removeProject(loc) {
    const key = keyOf(loc);
    const ctl = zak.sheet({
      title: `Remove “${nameOf(loc)}” from the list?`,
      subtitle: loc.path,
      content: el("p", { text: "This only forgets the project in this app. Kit files in the project stay where they are." }),
      confirm: { label: "Remove from List", danger: true },
      onConfirm: () => invoke("project_remove", { path: loc.path }),
    });
    ctl.done.then(async (ok) => {
      if (!ok) return;
      stores.delete(key);
      checkedOnce.delete(key);
      await zak.refreshInstalls();
      zak.select("global");
    });
  }

  zak.pages.installs = {
    render,
    locationDot,
    // Mounted pages read fresh inventory on open. Preserve all other scopes’ draft indicators.
    onRefresh() {
      for (const key of stores.keys()) {
        if (!findLoc(key)) {
          stores.delete(key);
          checkedOnce.delete(key);
        }
      }
    },
  };
})();
