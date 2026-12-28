"use strict";

// Agent Models page: a table of every known agent with an inspector for the selected one.
// Validation and saving stay in z-delegate; this page edits rows and shows its verdicts.
if (typeof zak !== "undefined") (function () {
  const { el, icon, invoke, errText, plural } = zak;

  const CUSTOM = "__custom__";
  const MODEL_RE = /^[a-z0-9][a-z0-9._:-]*\/[a-z0-9][a-z0-9._:-]*$/;
  const SOURCE_LABELS = { claude: "Claude", "claude-project": "Claude", codex: "Codex", "codex-project": "Codex", builtin: "Built-in", config: "Config only" };

  const M = {
    status: "idle", // idle | loading | ready | error
    error: null,
    missing: [],
    data: null,
    names: [],
    sources: {},
    legacy: {}, // alias-level thinking from the file, read only: the fallback for entries that carry none
    rows: {},
    orig: {},
    sel: null,
    filter: "all", groupFilter: "", collapsed: {},
    sort: { key: "agent", dir: 1 },
    q: "",
    chains: {},
    chainError: null,
    previewSeq: 0,
    banner: null, // { kind, message, reload }
    saving: false, reviewing: false,
    invalidEdit: null, ops: [], revision: 0, previewRevision: -1, profile: null, candidate: null, changes: null,
  };
  let ui = null; // refs for the mounted page
  let previewTimer = null;
  let stateRequest = 0;
  let profileChangedOnDisk = false;
  let copiedChain = null;
  const basePreviews = new Map();

  const DEFAULT_EFFORT = "medium";
  const emptyRow = () => ({ model: [], inherit: "", active: "" });
  const isEmpty = (r) => !r.model.length && !r.inherit && !r.active;
  const same = (a, b) => a.inherit === b.inherit && a.active === b.active && a.model.length === b.model.length && a.model.every((e, i) => e.id === b.model[i].id && e.thinking === b.model[i].thinking);
  const clone = (r) => ({ model: r.model.map((e) => ({ ...e })), inherit: r.inherit, active: r.active });

  // An entry with thinking "" is not set in the file. It resolves to the nearest alias-level thinking on the inherit chain, else medium.
  function effort(rows, name, entry) {
    if (entry.thinking) return entry.thinking;
    const seen = new Set();
    for (let cur = name; cur && !seen.has(cur) && rows[cur]; cur = rows[cur].inherit) {
      seen.add(cur);
      if (M.legacy[cur]) return M.legacy[cur];
    }
    return DEFAULT_EFFORT;
  }
  const resolved = (rows, name) => ({ ...rows[name], model: rows[name].model.map((e) => ({ id: e.id, thinking: effort(rows, name, e) })) });
  const chainText = (rows, name) => (rows[name].model.length ? rows[name].model.map((e) => `${e.id} · ${effort(rows, name, e)}`).join(" → ") : "—");

  function normAlias(v) {
    const entry = (x, legacy) => {
      if (typeof x === "string") return { id: x, thinking: legacy };
      if (x && typeof x === "object" && typeof x.id === "string") return { id: x.id, thinking: typeof x.thinking === "string" && x.thinking ? x.thinking : legacy };
      return null;
    };
    const list = (x, legacy) => (Array.isArray(x) ? x : x == null ? [] : [x]).map((e) => entry(e, legacy)).filter(Boolean);
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const legacy = typeof v.thinking === "string" ? v.thinking : "";
      return { model: list(v.model, legacy), inherit: typeof v.inherit === "string" ? v.inherit : "", active: typeof v.active === "string" ? v.active : "" };
    }
    return { model: list(v, ""), inherit: "", active: "" };
  }

  const changedNames = () => M.names.filter((n) => !same(M.rows[n], M.orig[n]));

  const effective = (name) => modelDraft.effectiveChain(M.rows, name);
  const displayModel = (id) => modelLabel(id, M.data?.automatic);

  function sourceText(name) {
    const labels = [...new Set((M.sources[name] || ["config"]).map((s) => SOURCE_LABELS[s] || s))];
    return labels.length > 1 ? labels.filter(label => label !== "Config only").join(", ") : labels.join(", ");
  }

  // ---- loading ----
  async function missingTools() {
    try {
      const t = await invoke("tool_status");
      zak.state.tools = t;
      const out = [];
      if (!t.node.path) out.push("Node.js (node)");
      if (!t.z_delegate.path) out.push("the z-delegate helper (z-delegate.cjs)");
      return out;
    } catch (e) {
      return [];
    }
  }

  const hasDraft = () => modelDraft.dirty(M) || !!M.invalidEdit;

  // A silent refresh keeps the page visible. A menu bar change needs a fresh hash before previewing.
  async function load(keepSelection, silent) {
    const request = ++stateRequest;
    if (!silent) {
      M.status = "loading";
      M.error = null;
      paintPage();
    }
    const revision = M.revision;
    try {
      const s = await invoke("models_state");
      if (request !== stateRequest) return;
      if (silent && hasDraft()) {
        if (profileChangedOnDisk) showProfileChange();
        return;
      }
      // Switching the viewed profile also increments revision. Reconcile the latest view below.
      if (silent && revision !== M.revision && !profileChangedOnDisk) return;
      if (!s || !Array.isArray(s.agents)) throw new Error((s && s.error) || "The model state was empty.");
      if (s.apiVersion !== 2) throw new Error("Update the zAgentKit kit to use Agent Models. This helper does not support API v2.");
      if (s.error) throw new Error(s.error);
      M.data = s;
      profileChangedOnDisk = false;
      M.ops = [];
      M.invalidEdit = null;
      M.chains = {};
      M.previewOk = false;
      M.revision++;
      M.candidate = s.config;
      const view = modelDraft.refreshView(M.profile, s);
      M.profile = view.profile;
      if (view.missing) M.sel = null;
      M.sources = {};
      for (const a of s.agents) M.sources[a.name] = a.sources;
      M.banner = view.missing ? { kind: "error", message: `${view.missing} no longer exists. Showing ${view.profile}.` } : null;
      setRows(s.config);
      if (!keepSelection || !M.names.includes(M.sel)) M.sel = null;
      M.status = "ready";
      paintPage();
      runPreview();
    } catch (e) {
      if (request !== stateRequest) return;
      if (silent) {
        if (!profileChangedOnDisk) return;
        if (hasDraft()) return showProfileChange();
        M.banner = { kind: "error", message: "Could not refresh the saved profile. " + errText(e), reload: true };
        paintBanner();
        return;
      }
      M.status = "error";
      M.error = errText(e);
      M.missing = await missingTools();
      paintPage();
    }
  }

  function setRows(config) {
    M.groupFilter = modelDraft.validGroupFilter(M.groupFilter, config?.groups);
    const aliases = (config && config.profiles && config.profiles[M.profile] && config.profiles[M.profile].aliases) || {};
    const base = (M.data.config && M.data.config.profiles && M.data.config.profiles[M.profile] && M.data.config.profiles[M.profile].aliases) || {};
    M.names = [...new Set([...M.data.agents.map((a) => a.name), ...Object.keys(aliases), ...Object.keys(base)])].sort((a, b) => a.localeCompare(b));
    M.rows = {}; M.orig = {}; M.legacy = {};
    for (const n of M.names) {
      const a = aliases[n];
      M.legacy[n] = a && typeof a === "object" && !Array.isArray(a) && typeof a.thinking === "string" ? a.thinking : "";
      M.rows[n] = normAlias(a);
      M.orig[n] = normAlias(base[n]);
    }
  }
  async function stage(op) {
    const revision = M.revision, profile = M.profile, hash = M.data.hash;
    const origin = ui;
    if (M.invalidEdit) { M.banner = { kind: "error", message: "Discard or correct the invalid edit first." }; paintBanner(); return false; }
    try {
      const candidateProfile = modelDraft.candidateProfile(profile, M.candidate, op);
      const r = await invoke("models_preview", { request: { apiVersion: 2, baseHash: hash, profile: candidateProfile, ops: [...M.ops, op] } });
      if (!modelDraft.current({ revision: M.revision, profile: M.profile, hash: M.data.hash }, { revision, profile, hash })) return false;
      if (r.status === 409) { if (origin === ui) showSaveConflict(); return false; }
      if (r.status !== 200) { M.banner = { kind: "error", message: (r.body.errors || [r.body.error || "Preview failed."]).join("\n") }; paintBanner(); return false; }
      Object.assign(M, modelDraft.append(M, op));
      M.profile = candidateProfile; M.previewOk = true;
      M.previewRevision = M.revision; M.candidate = r.body.config; M.changes = r.body.changes; M.chains = r.body.chains || {};
      M.banner = null;
      setRows(M.candidate); paintPage(); return true;
    } catch (e) { M.banner = { kind: "error", message: errText(e) }; paintBanner(); return false; }
  }

  function schedulePreview() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(runPreview, 300);
  }

  // The installed kit can change while the app sits in the background. Refresh when the window returns.
  // Unsaved edits are never discarded: with edits only the preview re-runs, without edits the state reloads too.
  function refreshOnReturn() {
    if (document.visibilityState === "hidden" || !ui || !ui.root.isConnected || M.status !== "ready") return;
    clearTimeout(previewTimer);
    previewTimer = setTimeout(() => {
      if (!ui || !ui.root.isConnected || M.status !== "ready") return;
      if (profileChangedOnDisk) {
        if (hasDraft()) showProfileChange();
        else load(true, true);
        return;
      }
      if (M.invalidEdit) return;
      if (modelDraft.dirty(M)) runPreview();
      else load(true, true);
    }, 300);
  }
  // The shell has no unmount hook, so the listeners live once for the page's lifetime and check the mounted state.
  window.addEventListener("focus", refreshOnReturn);
  document.addEventListener("visibilitychange", refreshOnReturn);

  function showProfileChange() {
    M.banner = { kind: "error", message: "The saved profile changed from the menu bar. Your draft is still open. Revert to reload the saved configuration." };
    paintBanner();
  }

  window.__TAURI__?.event?.listen("agent-profile-changed", () => {
    profileChangedOnDisk = true;
    if (M.status === "loading") {
      load(true);
      return;
    }
    if (M.status !== "ready") return;
    clearTimeout(previewTimer);
    if (!hasDraft()) {
      M.previewSeq++;
      load(true, true);
      return;
    }
    showProfileChange();
  }).catch(error => console.error("Unable to listen for profile changes", error));

  async function runPreview() {
    if (M.status !== "ready" || (profileChangedOnDisk && !hasDraft())) return;
    const origin = ui;
    M.previewOk = false; paintToolbar();
    const seq = ++M.previewSeq, revision = M.revision, profile = M.profile, baseHash = M.data.hash;
    try {
      const r = await invoke("models_preview", { request: { apiVersion: 2, baseHash, profile, ops: M.ops } });
      if (seq !== M.previewSeq || !modelDraft.current({ revision: M.revision, profile: M.profile, hash: M.data.hash }, { revision, profile, hash: baseHash })) return;
      if (r.status !== 200) {
        if (r.status === 422 && M.ops.at(-1)?.op === "editAliases") {
          Object.assign(M, modelDraft.rejectRow(M, (r.body.errors || [r.body.error || "Invalid edit."]).join("\n")));
          M.previewRevision = -1; paintInspector(); paintToolbar();
          runPreview();
        }
        if (modelDraft.previewFailure(M, r.status).conflict) { if (origin === ui) showSaveConflict(); return; }
        M.banner = { kind: "error", message: (r.body.errors || [r.body.error || "Preview failed."]).join("\n") };
        paintBanner(); return;
      }
      M.previewOk = true; M.previewRevision = revision; M.candidate = r.body.config; M.changes = r.body.changes; M.chains = r.body.chains || {}; M.chainError = null;
      const modelNotesChanged = r.body.automatic && JSON.stringify(M.data.automatic) !== JSON.stringify(r.body.automatic);
      if (r.body.automatic) M.data.automatic = r.body.automatic;
      setRows(M.candidate);
      if (ui && ui.root.isConnected) {
        M.names.forEach(paintRow); paintToolbar();
        if (modelNotesChanged) paintInspector();
      }
    } catch (e) {
      if (seq !== M.previewSeq || !modelDraft.current({ revision: M.revision, profile: M.profile, hash: M.data.hash }, { revision, profile, hash: baseHash })) return;
      M.chainError = errText(e);
      if (ui && ui.root.isConnected) {
        M.names.forEach(paintRow);
        M.banner = { kind: "error", message: "Preview failed. " + M.chainError, retry: true };
        paintBanner();
      }
    }
  }

  // ---- table ----
  // The cell lists the effective chain in order. An entry is marked bad only when the preview says no host can run it.
  function modelCell(name) {
    const r = M.rows[name];
    const { model: list, modelFrom } = effective(name);
    if (!list) return el("span", { class: "muted small", text: "Not set" });
    const preview = M.chains[name];
    const verdicts = new Map(((preview && preview.chain) || []).map((x) => [x.model, x]));
    const wrap = el("div", { class: "model-chain mono" });
    if (modelFrom !== name) {
      wrap.classList.add("muted");
      wrap.title = `Inherited from ${modelFrom}`;
    }
    list.forEach((e, i) => {
      const v = verdicts.get(e.id);
      const bad = !!v && !v.ok;
      const label = displayModel(e.id);
      const text = `${label} · ${effort(M.rows, name, e)}`;
      const line = el("div", { class: "chain-line" + (bad ? " bad" : ""), title: bad ? `${text}\n${(v.reasons || []).join("\n")}` : text },
        list.length > 1 ? el("span", { class: "chain-index", text: String(i + 1) }) : null,
        el("span", { class: "chain-model", text: label }),
        el("span", { class: "model-effort", text: effort(M.rows, name, e) }));
      if (e.id === r.active) line.append(el("span", { class: "active-badge", text: "active", title: "Active model: the router starts here" }));
      wrap.append(line);
    });
    const note = M.chainError ? "Preview unavailable" : preview && preview.error ? String(preview.error) : "";
    if (note) wrap.append(el("div", { class: "bad small", text: note, title: M.chainError || note }));
    return wrap;
  }

  function paintRow(name) {
    const refs = ui && ui.rowRefs[name];
    if (!refs) return;
    const r = M.rows[name];
    const changed = !same(r, M.orig[name]);
    refs.mark.hidden = !changed;
    refs.tr.classList.toggle("changed", changed);
    refs.model.replaceChildren(modelCell(name));
    refs.inherit.className = r.inherit ? "" : "muted";
    refs.inherit.textContent = r.inherit || "—";
  }

  function visibleNames() {
    return [...M.names].sort((a, b) => {
      const group = Number((M.sources[a] || []).includes("builtin")) - Number((M.sources[b] || []).includes("builtin"));
      if (group) return group;
      if (M.sort.key === "agent") return M.sort.dir * a.localeCompare(b);
      const value = (n) => M.sort.key === "inherit" ? M.rows[n].inherit : (effective(n).model || [])[0]?.id || "";
      const x = value(a);
      const y = value(b);
      if (!x || !y) return Number(!x) - Number(!y) || a.localeCompare(b);
      return M.sort.dir * x.localeCompare(y) || a.localeCompare(b);
    });
  }

  function contextTrigger(target, button) {
    target.addEventListener("contextmenu", e => { e.preventDefault(); button._menuFocusReturn = target; button._menuPoint = e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : null; button.click(); });
    target.addEventListener("keydown", e => { if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) { e.preventDefault(); e.stopPropagation(); button._menuFocusReturn = target; button.click(); } });
  }
  function agentActions(name) {
    const current = Object.entries(M.candidate.groups.membership).find(([n]) => n.toLowerCase() === name.toLowerCase())?.[1];
    return [ ...M.candidate.groups.items.map(g => ({ label: `Move to ${g.name}`, checked: g.id === current, onSelect: () => stage({ op: "moveAgent", agent: name, groupId: g.id }) })),
      { separator: true },
      { label: "Copy Chain", disabled: !!M.rows[name].inherit, onSelect: () => { copiedChain = M.rows[name].model.map(m => ({ ...m })); paintInspector(); } },
      { label: "Paste Chain", disabled: !!M.rows[name].inherit || modelToolbar.menuRules(null, null, 0, copiedChain, 0).pasteDisabled, onSelect: () => edit(name, row => { row.model = copiedChain.map(m => ({ ...m })); }, "pick") },
      { label: "Clear Settings", disabled: isEmpty(M.rows[name]), onSelect: () => edit(name, row => Object.assign(row, emptyRow()), "pick") },
    ];
  }

  function selectRow(name, focus) {
    M.sel = name;
    ui.inspector.classList.remove("outside-filter");
    for (const [n, r] of Object.entries(ui.rowRefs)) {
      r.tr.setAttribute("aria-selected", String(n === name));
      r.tr.tabIndex = n === name ? 0 : -1;
    }
    if (focus && ui.rowRefs[name]) {
      ui.rowRefs[name].tr.focus();
      ui.rowRefs[name].tr.scrollIntoView({ block: "nearest" });
    }
    paintInspector();
    ui.inspector.scrollTop = 0;
  }

  function paintBody() {
    ui.rowRefs = {};
    const names = visibleNames();
    ui.table.querySelectorAll("tbody").forEach(body => body.remove());
    const searchTerms = Object.fromEntries(names.map(n => [n, [M.rows[n].inherit,
      ...(effective(n).model || []).flatMap(m => [m.id, M.data.automatic?.[m.id]?.model || ""])]]));
    const groups = modelDraft.groupRows(names, M.candidate.groups, Object.fromEntries(names.map(n => [n, !isEmpty(M.rows[n])])), M.q.trim(), M.filter, M.groupFilter, searchTerms);
    const matches = groups.flatMap(group => group.visible);
    const visible = groups.flatMap(group => M.collapsed[group.id] ? [] : group.visible);
    if (!M.sel || !M.rows[M.sel]) M.sel = visible[0] || null;
    ui.matches.textContent = matches.length === names.length ? plural(names.length, "agent") : `${matches.length} of ${names.length} agents`;
    for (const group of groups) {
      const tbody = el("tbody"); ui.table.append(tbody);
      const members = Object.keys(M.candidate.groups.membership).filter(n => M.candidate.groups.membership[n] === group.id);
      const disclosure = el("button", { type: "button", class: "models-sort models-group-disclosure", id: modelDraft.focusId(group.id), "aria-expanded": String(!M.collapsed[group.id]), on: { click: () => { M.collapsed = modelDraft.toggle(M.collapsed, group.id); paintBody(); document.getElementById(modelDraft.focusId(group.id))?.focus(); } } }, icon("chevron"), el("span", { text: `${group.name} · ${modelToolbar.groupCount(group.visible.length, members.length)}` }));
      const action = el("button", { type: "button", class: "icon-btn models-group-action", title: "Group actions", "aria-label": `Actions for ${group.name}` }, icon("ellipsis"));
      const groupWrap = el("span", { class: "menu-wrap" }, action);
      const chainItem = () => {
        const takers = modelDraft.chainTakers(members, M.rows).length;
        return { label: `Set Chain for ${takers === members.length ? "All " + takers : `${takers} of ${members.length}`}…`, disabled: modelToolbar.menuRules(null, null, 0, null, takers).groupChainDisabled, onSelect: () => groupChain(group, members) };
      };
      zak.attachMenu(action, () => [
        chainItem(),
        { label: "Rename Group…", onSelect: () => manageGroups("rename", group) },
        { label: "Delete Group…", danger: true, disabled: M.candidate.groups.items.length < 2, onSelect: () => manageGroups("delete", group) },
        { separator: true }, { label: "Collapse Others", onSelect: () => { for (const g of M.candidate.groups.items) M.collapsed[g.id] = g.id !== group.id; paintBody(); } },
        { label: "New Group…", onSelect: () => manageGroups("add") }, { label: "Manage Groups…", onSelect: () => manageGroups("manage", group) },
      ]);
      contextTrigger(disclosure, action);
      tbody.append(el("tr", { class: "models-group" }, el("th", { colspan: "3", scope: "rowgroup" }, el("div", { class: "models-group-row" }, disclosure, groupWrap))));
      if (M.collapsed[group.id]) continue;
      for (const n of group.visible) {
      const mark = el("span", { class: "mark", title: "Changed", hidden: true }, el("span", { class: "sr", text: "Changed" }));
      const model = el("td");
      const inherit = el("td");
      const tr = el(
        "tr",
        { tabindex: n === (visible.includes(M.sel) ? M.sel : visible[0]) ? "0" : "-1", "aria-selected": String(n === M.sel), class: "row" },
        el("th", { scope: "row", class: "agent", title: n }, mark, el("span", { text: n })),
        inherit,
        model
      );
      const rowMenu = el("button", { type: "button", class: "sr", tabindex: "-1", "aria-label": `Actions for ${n}` });
      const rowWrap = el("span", { class: "menu-wrap" }, rowMenu);
      tr.firstElementChild.append(rowWrap);
      zak.attachMenu(rowMenu, () => agentActions(n));
      contextTrigger(tr, rowMenu);
      tr.addEventListener("click", () => selectRow(n, false));
      tr.addEventListener("keydown", (e) => {
        const list = Object.keys(ui.rowRefs);
        const i = list.indexOf(n);
        if (e.key === "ArrowDown" && i < list.length - 1) selectRow(list[i + 1], true);
        else if (e.key === "ArrowUp" && i > 0) selectRow(list[i - 1], true);
        else if (e.key === "Enter" || e.key === " ") selectRow(n, false);
        else return;
        e.preventDefault();
      });
      ui.rowRefs[n] = { tr, mark, model, inherit };
      tbody.append(tr);
      paintRow(n);
      }
    }
    ui.empty.hidden = matches.length > 0;
    ui.empty.replaceChildren(el("p", { text: names.length ? "No agents match these filters." : "No agents found." }));
    if (names.length) ui.empty.append(el("button", { class: "btn", type: "button", text: "Clear Filters", on: { click: () => {
      ui.search.value = M.q = M.groupFilter = "";
      M.filter = "all";
      ui.segButtons.forEach((b, i) => b.setAttribute("aria-checked", String(i === 0)));
      paintPage();
      ui.search.focus();
    } } }));
    ui.inspector.classList.toggle("outside-filter", !!M.sel && !matches.includes(M.sel));
  }

  const picker = createModelPicker(zak, CUSTOM, displayModel);
  const modelPicker = picker.modelPicker;

  // ---- inspector ----
  function paintInspector(focusKey) {
    picker.close();
    const box = ui.inspector;
    box.replaceChildren();
    const name = M.sel;
    if (!name) {
      box.append(el("p", { class: "inspector-empty", text: "Select an agent to edit its model chain, per-model effort and inheritance." }));
      return;
    }
    const r = M.rows[name];
    box.append(el("header", { class: "inspector-head" },
      el("h2", { class: "inspector-title", text: name }),
      el("p", { class: "small source-line", text: sourceText(name) }),
      el("p", { class: "small filtered-note", text: "This agent is outside your filters." })));
    if (M.invalidEdit && M.invalidEdit.name === name) box.append(el("p", { class: "bad", text: M.invalidEdit.error }), el("button", { class: "btn", type: "button", text: "Discard this edit", on: { click: () => {
      M.invalidEdit = null;
      if (profileChangedOnDisk && !hasDraft()) return load(true);
      setRows(M.candidate);
      paintPage();
    } } }));
    const eff = effective(name);
    const groupSelect = el("select", { class: "field", id: "ins-group" }, ...M.candidate.groups.items.map(g => el("option", { value: g.id, text: g.name })));
    groupSelect.value = Object.entries(M.candidate.groups.membership).find(([n]) => n.toLowerCase() === name.toLowerCase())?.[1] || "";
    groupSelect.addEventListener("change", () => { stage({ op: "moveAgent", agent: name, groupId: groupSelect.value }); });
    const chainActions = el("div", { class: "inline" }, ...agentActions(name)
      .filter(a => ["Copy Chain", "Paste Chain"].includes(a.label))
      .map(a => el("button", { class: "text-btn", type: "button", text: a.label.split(" ")[0], title: a.label,
        "aria-label": a.label, disabled: a.disabled, on: { click: a.onSelect } })));
    // model chain
    const chain = el("ol", { class: "chain" });
    r.model.forEach((m, i) => {
      const efforts = [...(M.data.efforts || [])];
      const cur = effort(M.rows, name, m);
      if (!efforts.includes(cur)) efforts.push(cur);
      const sel = el("select", { class: "field chain-effort", "aria-label": `Effort for ${m.id}`, "data-key": `eff${i}` }, ...efforts.map((x) => el("option", { value: x, text: x })));
      sel.value = cur;
      sel.addEventListener("change", () => edit(name, row => (row.model[i].thinking = sel.value), `eff${i}`));
      const ids = [m.id, ...(M.data.models || []).filter((x) => !r.model.some((e, j) => j !== i && e.id === x))];
      const idSel = modelPicker(ids, m.id, `Model ${i + 1}`, `id${i}`, (id) =>
        edit(name, row => {
          const entry = row.model[i];
          if (row.active === entry.id) row.active = id;
          entry.id = id;
        }, `id${i}`)
      );
      const grip = el("span", { class: "grip", role: "button", tabindex: "0", title: "Drag to reorder (Alt+Up or Alt+Down)", "aria-label": `Reorder ${m.id}. Alt+Up or Alt+Down moves it.`, "data-key": `grip${i}` }, icon("grip"));
      const li = el("li", { class: "chain-item" },
        el("div", { class: "chain-controls" }, grip, el("span", { class: "chain-position", text: `Model ${i + 1}` }), sel,
          iconBtn("x", `Remove ${m.id}`, false, () => removeModel(name, i), `rm${i}`)), idSel);
      grip.addEventListener("keydown", (e) => {
        if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
        e.preventDefault();
        move(name, i, e.key === "ArrowUp" ? -1 : 1);
      });
      dragReorder(grip, li, chain, (to) => move(name, i, to - i));
      chain.append(li);
    });
    const known = (M.data.models || []).filter((m) => !r.model.some((e) => e.id === m));
    const pick = modelPicker(known, "", "Add a model", "pick", (id) => {
      if (id === CUSTOM) {
        customRow.hidden = false;
        free.focus();
      } else addModel(name, id, "pick");
    }, true);
    const free = el("input", { class: "field mono", type: "text", placeholder: "provider/model-id", "aria-label": "Custom model id", autocomplete: "off", spellcheck: "false", "data-key": "free" });
    const err = el("p", { class: "field-error", role: "alert", hidden: true });
    const addFree = () => {
      const v = free.value.trim();
      if (!v) return;
      if (!MODEL_RE.test(v)) {
        err.textContent = "Use provider/model with lowercase letters, numbers and . _ : -";
        err.hidden = false;
        return;
      }
      if (r.model.some((e) => e.id === v)) {
        err.textContent = "That model is already in the chain.";
        err.hidden = false;
        return;
      }
      addModel(name, v, "free");
    };
    free.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        addFree();
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        customRow.hidden = true;
        err.hidden = true;
        pick.focus();
      }
    });
    const customRow = el("div", { class: "inline", hidden: true }, free, el("button", { class: "btn", type: "button", text: "Add", on: { click: addFree } }));
    box.append(el("div", { class: "inspector-section" }, el("h3", { text: "Model chain" }), chainActions));
    if (r.inherit) {
      const text = (eff.model || []).map((e) => `${displayModel(e.id)} · ${effort(M.rows, name, e)}`).join(", ");
      box.append(el("p", { class: "muted small", text: modelDraft.inheritNote(name, !!r.model.length, eff.modelFrom, text) }));
    } else box.append(r.model.length ? chain : el("p", { class: "muted small", text: "No model set." }), pick, customRow, err);

    // active model
    const chainIds = (eff.model || []).map((e) => e.id);
    // A pin left over from a replaced own chain is ignored by the router, so it shows as Automatic.
    const pin = r.model.length && eff.modelFrom !== name && !chainIds.includes(r.active) ? "" : r.active;
    const activeIds = pin && !chainIds.includes(pin) ? [...chainIds, pin] : chainIds;
    const activeSel = el("select", { class: "field", id: "ins-active", "data-key": "active" }, el("option", { value: "", text: "Automatic (first usable)" }), ...activeIds.map((x) => el("option", { value: x, text: displayModel(x) })));
    activeSel.value = pin;
    activeSel.addEventListener("change", () => edit(name, row => (row.active = activeSel.value), "active"));
    box.append(el("h3", {}, el("label", { for: "ins-active", text: "Active model" })), activeSel);

    // inherit
    const inhSel = picker.inheritPicker(M.names, M.candidate.groups, name, r.inherit,
      value => edit(name, row => {
        row.inherit = value;
        if (!effective(name).model?.some((e) => e.id === row.active)) row.active = "";
      }, "inherit"));
    inhSel.id = "ins-inherit";
    box.append(el("h3", {}, el("label", { for: "ins-inherit", text: "Inherit" })), inhSel);

    box.append(
      el("h3", {}, el("label", { for: "ins-group", text: "Group" })), groupSelect,
      el("div", { class: "inspector-foot" }, el("button", { class: "btn", type: "button", text: "Clear Settings", disabled: isEmpty(r), "data-key": "clear", on: { click: () => edit(name, row => Object.assign(row, emptyRow()), "pick") } }))
    );
    if (focusKey) {
      const t = box.querySelector(`[data-key="${focusKey}"]`) || box.querySelector("[data-key]");
      if (t) t.focus();
    }
  }

  function iconBtn(name, label, disabled, onClick, key) {
    return el("button", { class: "icon-btn", type: "button", "aria-label": label, title: label, disabled, "data-key": key, on: { click: onClick } }, icon(name));
  }

  // Pointer-based reorder: the row follows the pointer inside the list, and releasing commits the new index.
  // Escape or a cancelled pointer puts the row back.
  function dragReorder(grip, li, list, commit) {
    let from = -1;
    const stop = () => {
      from = -1;
      li.classList.remove("dragging");
    };
    grip.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      from = [...list.children].indexOf(li);
      grip.setPointerCapture(e.pointerId);
      li.classList.add("dragging");
      e.preventDefault();
    });
    grip.addEventListener("pointermove", (e) => {
      if (from < 0) return;
      const others = [...list.children].filter((x) => x !== li);
      const before = others.find((x) => {
        const b = x.getBoundingClientRect();
        return e.clientY < b.top + b.height / 2;
      });
      if (before) {
        if (li.nextElementSibling !== before) list.insertBefore(li, before);
      } else if (list.lastElementChild !== li) list.append(li);
    });
    grip.addEventListener("pointerup", () => {
      if (from < 0) return;
      const to = [...list.children].indexOf(li);
      const start = from;
      stop();
      if (to !== start) commit(to);
    });
    grip.addEventListener("pointercancel", () => {
      if (from < 0) return;
      const ref = [...list.children].filter((x) => x !== li)[from] || null;
      list.insertBefore(li, ref);
      stop();
    });
    grip.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || from < 0) return;
      const ref = [...list.children].filter((x) => x !== li)[from] || null;
      list.insertBefore(li, ref);
      stop();
    });
  }

  function edit(name, mutate, focusKey) {
    if (M.saving) return;
    // A preview can rebuild the rows while the inspector is open.
    const row = M.rows[name];
    mutate(row);
    M.invalidEdit = null;
    Object.assign(M, modelDraft.append(M, { op: "editAliases", profile: M.profile, edits: { [name]: isEmpty(row) ? null : resolved(M.rows, name) } }));
    const tableScroll = ui.table.parentElement;
    const scrollTop = tableScroll.scrollTop;
    paintBody();
    paintInspector(focusKey);
    paintToolbar();
    // Rebuilding the table rows can reset the scroll position in WebKit.
    tableScroll.scrollTop = scrollTop;
    schedulePreview();
  }
  function move(name, i, d) {
    const m = M.rows[name].model;
    const to = i + d;
    if (to < 0 || to >= m.length || !d) return;
    edit(name, row => row.model.splice(to, 0, row.model.splice(i, 1)[0]), `grip${to}`);
  }
  const removeModel = (name, i) =>
    edit(
      name,
      row => {
        if (row.model.splice(i, 1)[0].id === row.active) row.active = "";
      },
      "pick"
    );
  const addModel = (name, id, key) => edit(name, row => row.model.push({ id, thinking: DEFAULT_EFFORT }), key);

  function manageGroups(action, target) {
    if (!action) return;
    let selected = target?.id || M.candidate.groups.items[0]?.id;
    let editing = action === "rename" ? selected : action === "add" ? "new" : null;
    let confirming = action === "delete";
    let error = "";
    const content = el("div", { class: "manage-groups" });
    const list = el("div", { class: "manage-groups-list", role: "listbox", "aria-label": "Groups", tabindex: "0" });
    const message = el("p", { class: "manage-groups-error", role: "status" });
    const strip = el("div", { class: "manage-groups-confirm" });
    const add = el("button", { type: "button", title: "Add Group", "aria-label": "Add Group", on: { click: () => { editing = "new"; confirming = false; error = ""; draw(); } } }, icon("plus"));
    const remove = el("button", { type: "button", title: "Delete Group", "aria-label": "Delete Group", on: { click: () => startDelete() } }, icon("minus"));
    content.append(el("div", { class: "manage-groups-box" }, list, el("div", { class: "manage-groups-bar" }, add, remove)), message, strip, el("p", { class: "manage-groups-note", text: "Groups are shared across all profiles. Changes apply when you review and save." }));
    const count = id => Object.values(M.candidate.groups.membership).filter(value => value === id).length;
    async function commitName(input) {
      const groups = M.candidate.groups.items;
      const op = modelToolbar.groupNameOp(groups, editing === "new" ? null : editing, input.value);
      if (!op) { error = "Enter a valid, unique group name."; message.textContent = error; input.focus(); return; }
      if (!(await stage(op))) { error = M.banner?.message || "Draft changed."; message.textContent = error; return; }
      selected = op.id; editing = null; error = ""; draw(); list.focus();
    }
    async function removeGroup(destination) {
      const groups = M.candidate.groups.items;
      const op = modelToolbar.groupDeleteOp(groups, selected, destination);
      if (!op) return;
      const next = modelToolbar.groupSelectionAfterDelete(groups, selected);
      if (!(await stage(op))) { message.textContent = M.banner?.message || "Draft changed."; return; }
      M.groupFilter = modelDraft.groupFilterAfterDelete(M.groupFilter, op.id);
      selected = next; confirming = false; draw(); list.focus();
    }
    function startDelete() {
      const groups = M.candidate.groups.items;
      if (groups.length < 2 || editing) return;
      if (!count(selected)) removeGroup(modelToolbar.groupDestination(groups, selected));
      else { confirming = true; draw(); }
    }
    function draw() {
      const groups = M.candidate.groups.items;
      const rows = editing === "new" ? [...groups, { id: "new", name: "New Group" }] : groups;
      list.replaceChildren(...rows.map(g => {
        const active = editing === g.id;
        const row = el("div", { class: "manage-groups-row", role: "option", "aria-selected": String((editing === "new" ? "new" : selected) === g.id), on: { click: () => { if (!editing) { selected = g.id; confirming = false; strip.hidden = true; list.querySelectorAll('[role="option"]').forEach(option => option.setAttribute("aria-selected", String(option === row))); list.focus(); } }, dblclick: () => { if (!editing) { selected = g.id; editing = g.id; confirming = false; draw(); } } } });
        if (active) {
          const input = el("input", { class: "manage-groups-input", "aria-label": "Group name", value: g.name });
          input.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); commitName(input); } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); editing = null; error = ""; draw(); list.focus(); } });
          row.append(input); requestAnimationFrame(() => { input.focus(); input.select(); });
        } else row.append(el("span", { class: "manage-groups-name", text: g.name }), el("span", { class: "manage-groups-count", text: String(count(g.id)) }));
        return row;
      }));
      remove.disabled = groups.length < 2 || !!editing;
      message.textContent = error;
      strip.replaceChildren(); strip.hidden = !confirming;
      if (confirming) {
        const group = groups.find(g => g.id === selected);
        if (!group) { confirming = false; strip.hidden = true; return; }
        const destination = el("select", { "aria-label": "Destination group" }, ...groups.filter(g => g.id !== selected).map(g => el("option", { value: g.id, text: g.name })));
        destination.value = modelToolbar.groupDestination(groups, selected);
        strip.append(el("span", { text: `Delete “${group.name}” and move its ${count(group.id)} agents to` }), destination, el("button", { class: "btn", type: "button", text: "Cancel", on: { click: () => { confirming = false; draw(); list.focus(); } } }), el("button", { class: "btn danger", type: "button", text: "Delete", on: { click: () => removeGroup(destination.value) } }));
      }
    }
    list.addEventListener("keydown", e => {
      if (editing) return;
      const groups = M.candidate.groups.items, index = groups.findIndex(g => g.id === selected);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); selected = groups[Math.max(0, Math.min(groups.length - 1, index + (e.key === "ArrowDown" ? 1 : -1)))].id; confirming = false; draw(); list.focus(); list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" }); }
      else if (e.key === "Enter") { e.preventDefault(); editing = selected; confirming = false; draw(); }
      else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); startDelete(); }
    });
    draw();
    zak.sheet({ title: "Manage Groups", content, confirm: { label: "Done" } });
    if (!editing) list.focus();
  }

  // An asynchronous preview belongs to the page and sheet state that requested it.
  const canOpenSheet = origin => origin === ui && origin.root.isConnected && !document.querySelector("dialog[open]");

  function showError(message) { M.banner = { kind: "error", message }; paintBanner(); }

  async function previewBulk(op, content, label) {
    const revision = M.revision, profile = M.profile, hash = M.data.hash;
    const target = op.profile;
    const origin = ui;
    if (!canOpenSheet(origin)) return;
    try {
      const request = { apiVersion: 2, baseHash: hash, profile: target };
      let original = M.chains;
      if (target !== profile) {
        const baseline = await invoke("models_preview", { request: { ...request, ops: M.ops } });
        if (!canOpenSheet(origin)) return;
        if (baseline.status === 409) { showSaveConflict(); return; }
        if (baseline.status !== 200) { showError(baseline.body.error || "Could not preview this profile."); return; }
        original = baseline.body.chains || {};
      }
      const result = await invoke("models_preview", { request: { ...request, ops: [...M.ops, op] } });
      if (!canOpenSheet(origin)) return;
      if (!modelDraft.current({ revision: M.revision, profile: M.profile, hash: M.data.hash }, { revision, profile, hash })) { showError("The draft changed. Preview again."); return; }
      if (result.status === 409) { showSaveConflict(); return; }
      if (result.status !== 200) { showError((result.body.errors || [result.body.error || "Preview failed."]).join("\n")); return; }
      const before = M.candidate.profiles[target].aliases || {};
      const after = result.body.config.profiles[target].aliases || {};
      const chains = result.body.chains || {};
      const changed = [...new Set([...Object.keys(before), ...Object.keys(after), ...Object.keys(original), ...Object.keys(chains)])].filter(n => JSON.stringify(before[n]) !== JSON.stringify(after[n]) || JSON.stringify(original[n]) !== JSON.stringify(chains[n]));
      const pins = changed.filter(n => (before[n]?.active || "") !== (after[n]?.active || ""));
      content.replaceChildren(el("p", { text: `Changed agents: ${changed.join(", ") || "None"}` }), el("p", { text: `Affected pins: ${pins.map(n => `${n}: ${before[n]?.active || "automatic"} → ${after[n]?.active || "automatic"}`).join(", ") || "None"}` }));
      zak.sheet({ title: label, subtitle: `Profile · ${target}`, content, confirm: { label: "Stage change", disabled: !changed.length }, onConfirm: async c => { if (!modelDraft.current({ revision: M.revision, profile: M.profile, hash: M.data.hash }, { revision, profile, hash })) { c.setStatus("The draft changed. Preview again.", "error"); return { stay: true }; } if (!(await stage(op))) { c.setStatus(M.banner?.message || "Draft changed.", "error"); return { stay: true }; } } });
    } catch (e) { if (canOpenSheet(origin)) showError(errText(e)); }
  }

  function replaceModel(targetProfile = M.profile) {
    if (M.previewRevision !== M.revision) { showError("Wait for the current preview."); return; }
    let from = "", to = "";
    const aliases = M.candidate.profiles[targetProfile].aliases || {};
    const used = [...new Set(Object.values(aliases).flatMap(a => normAlias(a).model.map(x => x.id)))];
    const content = el("div", { class: "plan" });
    const source = el("div"), target = el("div");
    const draw = () => { source.replaceChildren(modelPicker(used, from, "Source model", "source", x => { from = x; draw(); })); target.replaceChildren(modelPicker(M.data.models || [], to, "Target model", "target", x => { to = x; draw(); })); };
    const effortSelect = el("select", { class: "field", "aria-label": "Replacement effort" }, el("option", { value: "", text: "Keep effort" }), ...(M.data.efforts || []).map(x => el("option", { value: x, text: x })));
    content.append(el("p", { text: "Source model" }), source, el("p", { text: "Target model" }), target, el("p", { text: "Replacement effort" }), effortSelect); draw();
    zak.sheet({ title: "Replace model", subtitle: `Profile · ${targetProfile}`, content, confirm: { label: "Preview" }, onConfirm: c => { if (!from || !to || from === to) { c.setStatus("Choose two different models.", "error"); return { stay: true }; } const op = modelDraft.replaceOp(targetProfile, from, to, effortSelect.value); setTimeout(() => previewBulk(op, el("div"), "Review replacement"), 0); } });
  }

  function groupChain(group, members) {
    if (M.previewRevision !== M.revision) { showError("Wait for the current preview."); return; }
    const model = [];
    const takers = modelDraft.chainTakers(members, M.rows);
    const skipped = members.filter((n) => !takers.includes(n));
    const content = el("div", { class: "plan" }, el("p", { text: `${members.length} members, including members hidden by filters.` }));
    if (skipped.length) content.append(el("p", { text: `Skipped because they inherit: ${skipped.join(", ")}.` }));
    const list = el("div"); content.append(list);
    function draw() {
      list.replaceChildren();
      model.forEach((entry, i) => {
        const effortSelect = el("select", { class: "field", "aria-label": `Effort for ${entry.id}` }, ...(M.data.efforts || []).map(x => el("option", { value: x, text: x })));
        effortSelect.value = entry.thinking; effortSelect.addEventListener("change", () => { entry.thinking = effortSelect.value; });
        list.append(el("div", { class: "inline" }, el("span", { text: entry.id }), effortSelect, el("button", { class: "btn", type: "button", text: "↑", disabled: i === 0, on: { click: () => { [model[i - 1], model[i]] = [model[i], model[i - 1]]; draw(); } } }), el("button", { class: "btn", type: "button", text: "↓", disabled: i === model.length - 1, on: { click: () => { [model[i + 1], model[i]] = [model[i], model[i + 1]]; draw(); } } }), el("button", { class: "btn", type: "button", text: "Remove", on: { click: () => { model.splice(i, 1); draw(); } } })));
      });
      list.append(modelPicker((M.data.models || []).filter(id => !model.some(x => x.id === id)), "", "Add model", "bulk-model", id => { model.push({ id, thinking: DEFAULT_EFFORT }); draw(); }));
    }
    draw();
    zak.sheet({ title: `Set model chain · ${group.name}`, content, confirm: { label: "Preview" }, onConfirm: c => { if (!model.length) { c.setStatus("Add a model.", "error"); return { stay: true }; } const op = modelDraft.groupOp(M.profile, group.id, members, model); setTimeout(() => previewBulk(op, el("div"), "Review group chain"), 0); } });
  }

  function openModelPins() {
    if (!canOpenSheet(ui)) return;
    const rows = (M.data.models || []).filter(id => M.data.automatic?.[id]).map((id, index) => {
      const label = displayModel(id).split(" · ")[0];
      const [provider, family] = id.split("/");
      const prefix = provider === "anthropic" ? `claude-${family}-` : "gpt-";
      const listId = `model-pin-options-${index}`;
      const input = el("input", { class: "field mono", type: "text", list: listId, "aria-label": `${label} pin`,
        placeholder: "Catalog default", autocomplete: "off", spellcheck: "false", disabled: true });
      const options = el("datalist", { id: listId }, ...(M.data.models || [])
        .filter(model => model.startsWith(`${provider}/${prefix}`) &&
          (!family.startsWith("auto-") || model.endsWith(family.slice(4))))
        .map(model => el("option", { value: model.split("/")[1] })));
      const current = el("td", { class: "pin-current", text: "Loading…" });
      const note = el("p", { class: "small muted", hidden: true });
      const row = el("tr", {}, el("th", { scope: "row", text: label }), current, el("td", {}, input, options, note));
      return { id, input, current, note, row, pin: null };
    });
    const table = el("table", { class: "table pin-table" },
      el("thead", {}, el("tr", {}, ...["Auto model", "Current model", "Pin"].map(text => el("th", { scope: "col", text })))),
      el("tbody", {}, ...rows.map(row => row.row)));
    const paths = el("p", { class: "small muted mono pin-paths" });
    const content = el("div", { class: "plan" }, table,
      el("p", { class: "small muted", text: "Pins apply across all profiles. Clear a pin to follow the host default or catalog." }), paths);
    const sheet = zak.sheet({ title: "Model Pins", content, confirm: { label: "Save Changes", disabled: true }, onConfirm: save });

    function changes() {
      return rows.filter(({ pin, input }) => pin && !pin.override && input.value.trim() !== pin.value);
    }

    function confirm() {
      sheet.setConfirm({ label: "Save Changes", disabled: !changes().length });
    }

    async function loadPins(message, pending = new Map()) {
      for (const row of rows) { row.pin = null; row.input.disabled = true; }
      confirm();
      sheet.setStatus("Loading pins…");
      try {
        const res = await invoke("models_preview", { request: { apiVersion: 2, modelPins: true } });
        if (!content.isConnected) return;
        if (res.status !== 200) throw new Error(res.body.errors?.join("\n") || res.body.error || "Could not load the pins.");
        const files = new Set();
        for (const row of rows) {
          const pin = res.body.pins[row.id], choice = res.body.automatic[row.id];
          const target = choice?.model?.split("/")[1];
          const source = pin?.override ? "Environment" : choice?.origin === "codex" ? "Codex default" : choice?.source === "pin" ? "Pinned" : "Latest";
          row.current.replaceChildren(el("span", { class: "mono", text: target || "Unavailable" }),
            target ? el("div", { class: "small muted", text: source }) : null);
          row.pin = pin?.status === 200 ? pin : null;
          row.input.disabled = !row.pin || row.pin.override;
          row.input.value = row.pin ? pending.get(row.id) ?? row.pin.value : "";
          row.input.placeholder = choice?.origin === "codex" ? "Follow Codex" : "Catalog default";
          row.input.title = row.pin?.path || "";
          if (row.pin) files.add(row.pin.path);
          row.note.textContent = pin?.override ? `Set by ${pin.key}` : row.pin ? "" : pin?.errors?.join(" ") || "Pin unavailable.";
          row.note.hidden = !row.note.textContent;
        }
        paths.replaceChildren(...[...files].map(text => el("span", { text })));
        sheet.setStatus(message || "", message ? "error" : "");
        confirm();
      } catch (error) {
        if (content.isConnected) sheet.setStatus(errText(error), "error");
      }
    }

    async function save() {
      const edits = changes().map(({ id, input, pin }) => ({
        modelPin: id, value: input.value.trim(), baseHash: pin.hash, destination: pin.destination,
      }));
      if (!edits.length) return { stay: true };
      for (const row of rows) row.input.disabled = true;
      try {
        const res = await invoke("models_save", { request: { apiVersion: 2, modelPins: edits } });
        if (res.status === 409) {
          await loadPins(res.body.error, new Map(edits.map(edit => [edit.modelPin, edit.value])));
          return { stay: true };
        }
        if (res.status !== 200) throw new Error(res.body.errors?.join("\n") || res.body.error || "Could not save the pins.");
        M.data.automatic = res.body.automatic;
        paintPage();
        if (!M.invalidEdit) runPreview();
      } finally {
        for (const row of rows) row.input.disabled = !row.pin || row.pin.override;
      }
    }

    for (const { input } of rows) input.addEventListener("input", confirm);
    loadPins();
  }

  // ---- toolbar, banner, save ----
  function paintToolbar() {
    if (!ui) return;
    const n = M.ops.length;
    M.profileState = modelDraft.profileState(M.profile, M.data?.config, M.candidate);
    ui.profileStatus.textContent = M.status === "ready" ? modelDraft.profileSummary(M.data, M.candidate.activeProfile) : "";
    ui.profileStatus.title = ui.profileStatus.textContent;
    ui.profileStatus.classList.toggle("overridden", !!M.data?.profileError);
    ui.profileStatus.hidden = !ui.profileStatus.textContent;
    if (ui.profile) {
      const config = modelDraft.toolbarConfig(M.status, M.data, M.candidate);
      [ui.profileWrap, ui.groupFilter, ui.groupMenu].forEach(control => { control.hidden = !config; });
      ui.profile.replaceChildren(el("span", { class: "profile-trigger-name", text: M.profile || "" }), icon("chevron"));
      ui.profile.setAttribute("aria-label", `Profile: ${M.profile || ""}`);
      ui.profile.title = M.profile || "";
      ui.profile.disabled = M.status !== "ready" || M.saving || !!M.invalidEdit;
      M.groupFilter = modelDraft.validGroupFilter(M.groupFilter, config?.groups);
      ui.groupFilter.replaceChildren(el("option", { value: "", text: "All groups" }), ...(config?.groups?.items || []).map(g => el("option", { value: g.id, text: g.name })));
      ui.groupFilter.value = M.groupFilter;
      ui.groupMenu.disabled = ui.profile.disabled;
      ui.pins.hidden = !config || !M.data?.pinEditing;
      ui.pins.disabled = M.saving;
    }
    ui.revert.hidden = !n && !M.invalidEdit;
    ui.revert.disabled = M.saving;
    ui.save.hidden = M.status !== "ready";
    const changes = modelReview.changeCount(M.data?.config, M.candidate, M.ops);
    ui.save.disabled = M.reviewing || changes === 0 || !modelDraft.canSave(M) || M.saving || !M.data || M.data.apiVersion !== 2;
    ui.save.textContent = M.saving ? "Saving…" : M.reviewing ? "Preparing…" :
      n && M.previewRevision !== M.revision && !M.invalidEdit && !M.chainError ? "Validating…" :
      changes ? `Review ${plural(changes, "Change")}…` : "Review Changes…";
    ui.save.classList.toggle("primary", changes > 0);
    ui.save.title = changes ? "Review staged changes before saving (⌘S)" : "Edit a model, profile or group to review changes";
  }

  function paintBanner() {
    if (!ui) return;
    ui.banner.replaceChildren();
    const b = M.banner;
    if (!b) return;
    const retry = el("button", { class: "btn", type: "button", text: "Try Again", on: { click: () => {
      M.banner = null;
      paintBanner();
      if (b.reload) load(true, true);
      else runPreview();
    } } });
    ui.banner.append(zak.banner(b.kind, b.message, b.retry || b.reload ? [retry] : []));
  }

  // ---- save plan sheet ----
  const dash = (v) => (v ? v : "—");

  function diffLine(label, before, after, removed) {
    return el(
      "li",
      { class: "diff-line" },
      el("span", { class: "diff-field", text: label }),
      el("span", { class: "mono diff-before", text: before }),
      el("span", { class: "diff-arrow", "aria-hidden": "true", text: "→" }),
      el("span", { class: "mono diff-after" + (removed ? " bad" : ""), text: after })
    );
  }

  function showSaveConflict(c) {
    if (!c && !canOpenSheet(ui)) {
      M.banner = { kind: "error", message: "The configuration changed on disk. Review your draft again.", retry: true };
      paintBanner();
      return;
    }
    if (!c) c = zak.sheet({ title: "Save agent models?", subtitle: M.data.path || "agents.json", subtitleMono: true });
    const profiles = modelDraft.affectedProfiles(M.ops, M.profile);
    c.setStatus(`agents.json changed on disk after you loaded it. Nothing was saved. Reloading discards your edits. Affected profiles: ${profiles.join(", ") || "none"}.`, "error");
    c.setConfirm({ label: "Reload and Discard Edits", danger: true, run: async () => void (await load(true)) });
    c.setCancelLabel("Keep Editing");
    setTimeout(() => document.querySelector("#sheet .sheet-buttons button")?.focus(), 0);
    return { stay: true };
  }

  // Save opens the plan sheet. The validator's verdicts (409, 422) stay inside it, so nothing is lost on a refusal.
  async function openSave() {
    if (M.saving || M.reviewing || !canOpenSheet(ui)) return;
    if (!modelDraft.canSave(M) || !M.changes) return;
    const currentUi = ui;
    M.reviewing = true;
    paintToolbar();
    const ops = M.ops.slice();
    const revision = M.revision;
    const label = `Save ${plural(modelReview.changeCount(M.data.config, M.candidate, ops), "change")}`;
    const content = el("div", { class: "plan" });
    const beforeChains = {}, afterChains = {};
    try {
      for (const profile of new Set([...Object.keys(M.data.config.profiles), ...Object.keys(M.candidate.profiles)])) {
        if (M.data.config.profiles[profile]) {
          const key = JSON.stringify([M.data.hash, profile]);
          if (!basePreviews.has(key)) {
            const r = await invoke("models_preview", { request: { apiVersion: 2, baseHash: M.data.hash, profile, ops: [] } });
            if (!canOpenSheet(currentUi) || revision !== M.revision) return;
            if (modelDraft.reviewPreviewOutcome(r.status) === "conflict") { showSaveConflict(); return; }
            if (modelDraft.reviewPreviewOutcome(r.status) === "error") throw new Error("Base preview failed.");
            basePreviews.set(key, r.body.chains || {});
          }
          beforeChains[profile] = basePreviews.get(key);
        }
        if (M.candidate.profiles[profile]) {
          if (profile === M.profile) afterChains[profile] = M.chains;
          else {
            const r = await invoke("models_preview", { request: { apiVersion: 2, baseHash: M.data.hash, profile, ops } });
            if (!canOpenSheet(currentUi) || revision !== M.revision) return;
            if (modelDraft.reviewPreviewOutcome(r.status) === "conflict") { showSaveConflict(); return; }
            if (modelDraft.reviewPreviewOutcome(r.status) === "error") throw new Error("Candidate preview failed.");
            afterChains[profile] = r.body.chains || {};
          }
        }
      }
    } catch (e) { if (canOpenSheet(currentUi)) showError(errText(e)); return; }
    finally { M.reviewing = false; paintToolbar(); }
    if (!canOpenSheet(currentUi) || revision !== M.revision || !modelDraft.canSave(M)) return;
    const review = modelReview.build(M.data.config, M.candidate, ops, beforeChains, afterChains);
    if (review.profileChanges.length) content.append(el("h3", { text: "Profiles" }), ...review.profileChanges.map(text => el("p", { text })));
    for (const profile of review.profiles) {
      content.append(el("h3", { text: profile.name }));
      for (const alias of profile.aliases) {
        const lines = ["model", "saved", "inherit", "active"].filter(key => alias.before[key] !== alias.after[key]).map(key => diffLine(key === "saved" ? "saved chain (unused)" : key, alias.before[key], alias.after[key], false));
        content.append(el("section", { class: "plan-host" }, el("h3", { text: alias.agent }), el("ul", { class: "diff" }, ...lines)));
      }
    }
    if (review.groupChanges.length) content.append(el("h3", { text: "Groups" }), ...review.groupChanges.map(text => el("p", { text })));
    const reviewSheet = zak.sheet({
      title: "Save agent models?",
      subtitle: M.data.path || "agents.json",
      subtitleMono: true,
      content,
      confirm: { label },
      onConfirm: async (c) => {
        M.saving = true;
        M.banner = null;
        paintBanner();
        paintToolbar();
        try {
          if (revision !== M.revision || !modelDraft.canSave(M)) { c.setStatus("The draft changed. Close this sheet and review it again.", "error"); return { stay: true }; }
          const r = await invoke("models_save", { request: { apiVersion: 2, ops, baseHash: M.data.hash } });
          if (r.status === 200) {
            const where = (r.body && r.body.path) || M.data.path;
            await load(true);
            const fallbackNotice = M.banner?.message;
            M.banner = { kind: "ok", message: `${fallbackNotice ? `${fallbackNotice} ` : ""}Saved to ${where}.${r.body.backupPath ? ` Migration backup: ${r.body.backupPath}` : ""}` };
            paintBanner();
            const notice = M.banner;
            setTimeout(() => { if (M.banner === notice) { M.banner = null; paintBanner(); } }, 5000);
            return undefined;
          }
          if (r.status === 409) {
            return showSaveConflict(c);
          }
          if (r.status === 422) {
            const errs = (r.body && r.body.errors) || ["The configuration is not valid."];
            c.setStatus(errs.map(String).join("\n"), "error");
            return { stay: true };
          }
          c.setStatus((r.body && (r.body.error || JSON.stringify(r.body))) || `Save failed (status ${r.status}).`, "error");
          return { stay: true };
        } finally {
          M.saving = false;
          paintToolbar();
        }
      },
    });
    reviewSheet.done.then(saved => {
      if (!saved && canOpenSheet(currentUi)) ui.save.focus();
    });
  }

  function revert() {
    if (profileChangedOnDisk) return load(true);
    Object.assign(M, modelDraft.revert(M)); M.invalidEdit = null; M.changes = null; M.candidate = M.data.config;
    M.profile = modelDraft.refreshView(M.profile, M.data).profile;
    setRows(M.data.config);
    M.banner = null;
    paintBanner();
    paintBody();
    paintInspector();
    paintToolbar();
    schedulePreview();
  }

  // ---- page shell ----
  function setupHint() {
    const parts = M.missing.length ? `Missing: ${M.missing.join(" and ")}.` : "The model editor could not start.";
    return parts;
  }

  function paintPage() {
    if (!ui || !ui.root.isConnected) return;
    const ready = M.status === "ready";
    ui.main.hidden = !ready;
    ui.inspector.hidden = !ready;
    ui.resizer.hidden = !ready;
    ui.state.hidden = ready;
    ui.search.disabled = !ready;
    ui.segButtons.forEach((b) => (b.disabled = !ready));
    if (M.status === "loading" || M.status === "idle") {
      ui.state.replaceChildren(el("p", { class: "loading", text: "Loading agents…" }));
    } else if (M.status === "error") {
      ui.state.replaceChildren(
        el("h2", { text: "Agent Models is unavailable" }),
        el("p", { text: setupHint() }),
        el("p", { class: "muted", text: "Check the delegation kit on This Mac and make sure Node.js is on your login-shell PATH." }),
        el("p", { class: "muted mono block", text: M.error || "" }),
        el("div", { class: "inline" }, el("button", { class: "btn", type: "button", text: "This Mac", on: { click: () => zak.select("global") } }),
          el("button", { class: "btn primary", type: "button", text: "Try Again", on: { click: () => load(false) } }))
      );
    }
    if (ready) {
      paintBody();
      paintInspector();
      paintBanner();
    }
    paintToolbar();
  }

  function render(container) {
    container.replaceChildren();
    const search = el("input", { class: "field search", type: "search", placeholder: "Search agents or models", "aria-label": "Search agents or models", title: "Search agents or models (⌘F)", autocomplete: "off", spellcheck: "false" });
    search.value = M.q;
    search.addEventListener("input", () => {
      M.q = search.value;
      if (M.q.trim()) M.collapsed = {};
      paintBody();
      ui.table.parentElement.scrollTop = 0;
    });
    search.addEventListener("keydown", e => {
      if (e.key === "Enter" || e.key === "ArrowDown") {
        const first = Object.keys(ui.rowRefs)[0];
        if (first) { e.preventDefault(); selectRow(first, true); }
      }
    });
    const segDefs = [["all", "All"], ["configured", "Set"], ["unconfigured", "Unset"]];
    const seg = el("div", { class: "seg", role: "radiogroup", "aria-label": "Filter agents" });
    const segButtons = segDefs.map(([v, label]) => {
      const b = el("button", { type: "button", role: "radio", "aria-checked": String(M.filter === v), text: label });
      b.addEventListener("click", () => {
        M.filter = v;
        segButtons.forEach((x, i) => x.setAttribute("aria-checked", String(segDefs[i][0] === v)));
        paintBody();
      });
      return b;
    });
    seg.append(...segButtons);
    const profileStatus = el("span", { class: "profile-status", role: "status" });
    const profile = el("button", { class: "field profile-switcher", type: "button", "aria-label": "Viewed profile", "aria-haspopup": "menu", "aria-expanded": "false" });
    let popover = null;
    function closeProfiles(focus = false) {
      if (!popover) return;
      zak.closeMenu(); popover.remove(); popover = null;
      profile.setAttribute("aria-expanded", "false");
      document.removeEventListener("pointerdown", outsideProfiles, true);
      if (focus) profile.focus();
    }
    function outsideProfiles(e) {
      if (popover && !popover.contains(e.target) && !profile.contains(e.target) && !e.target.closest?.(".menu")) closeProfiles();
    }
    function showProfiles() {
      if (popover) { closeProfiles(true); return; }
      popover = el("div", { class: "menu profile-popover", role: "menu" });
      const states = modelToolbar.profileRows(M.candidate?.profiles, M.data?.config?.activeProfile, M.candidate?.activeProfile, M.profile);
      states.forEach(state => {
        const { name } = state;
        const row = el("div", { class: "menu-item profile-entry", role: "none" });
        const select = el("button", { type: "button", role: "menuitemradio", "aria-checked": String(state.viewed), "aria-label": state.accessibleName, class: "profile-select", title: name });
        select.append(el("span", { class: "menu-check", "aria-hidden": "true", title: state.active ? "Active profile" : null }, state.active ? icon("check") : null),
          el("span", { class: "profile-name", text: name }));
        if (state.pendingActive) select.append(el("span", { class: "profile-flag", text: "After save" }));
        select.addEventListener("click", () => { closeProfiles(); M.profile = name; M.revision++; M.changes = null; setRows(M.candidate); paintPage(); runPreview(); profile.focus(); });
        const more = el("button", { type: "button", class: "icon-btn profile-more", "aria-label": "Actions for " + name, title: "Actions for " + name }, icon("ellipsis"));
        zak.attachMenu(more, () => profileItems(name));
        contextTrigger(select, more);
        row.append(select, more); if (state.viewed) row.classList.add("viewed");
        popover.append(row);
      });
      popover.append(el("div", { class: "menu-sep", role: "separator" }), el("button", { type: "button", class: "menu-item profile-new", role: "menuitem", on: { click: () => { closeProfiles(true); newProfile(); } } }, el("span", { class: "menu-check", "aria-hidden": "true" }, icon("plus")), el("span", { text: "New Profile…" })));
      popover.addEventListener("keydown", e => {
        const rows = [...popover.querySelectorAll(".profile-select, .profile-new")];
        const index = rows.indexOf(document.activeElement);
        if (e.key === "ArrowDown" || e.key === "ArrowUp") { rows[(index + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length].focus(); e.preventDefault(); }
        else if (e.key === "ArrowRight" && index >= 0 && index < states.length) {
          const more = rows[index].parentElement.querySelector(".profile-more");
          more._menuFocusReturn = rows[index];
          more.click();
          e.preventDefault();
        }
        else if (e.key === "Escape") { e.stopPropagation(); closeProfiles(true); e.preventDefault(); }
        else if (e.key === "Tab") {
          const entries = [...popover.querySelectorAll("button:not(:disabled)")];
          if ((e.shiftKey && e.target === entries[0]) || (!e.shiftKey && e.target === entries.at(-1))) closeProfiles(true);
        }
      });
      popover.style.minWidth = `${Math.min(320, Math.max(260, profile.offsetWidth))}px`;
      profile.parentElement.append(popover); profile.setAttribute("aria-expanded", "true");
      document.addEventListener("pointerdown", outsideProfiles, true);
      (popover.querySelector('[aria-checked="true"]') || popover.querySelector(".profile-new")).focus();
    }
    profile.addEventListener("click", showProfiles);
    profile.addEventListener("keydown", e => { if (e.key === "ArrowDown") { e.preventDefault(); if (!popover) showProfiles(); } });
    function newProfile() {
      const input = el("input", { class: "field", "aria-label": "Name", value: "" });
      const source = el("select", { class: "field", "aria-label": "Start from" }, ...Object.keys(M.candidate.profiles).map(name => el("option", { value: name, text: name })));
      source.value = M.profile;
      const content = el("div", { class: "plan" }, el("label", {}, "Name", input), el("label", {}, "Start from", source), el("p", { text: "A new profile starts as a full copy. Changes apply when you review and save." }));
      const sheet = zak.sheet({ title: "New Profile", content, confirm: { label: "Create" }, onConfirm: async c => {
        const name = input.value.trim();
        if (!modelToolbar.validProfileName(name, Object.keys(M.candidate.profiles))) {
          c.setStatus("Use a unique name of 1–64 letters, digits, spaces, periods, underscores or hyphens, starting with a letter or digit.", "error"); return { stay: true };
        }
        if (!(await stage({ op: "duplicateProfile", from: source.value, name }))) { c.setStatus(M.banner?.message || "Draft changed.", "error"); return { stay: true }; }
        M.profile = name; M.revision++; M.changes = null; setRows(M.candidate); paintPage(); runPreview();
      } });
      input.focus();
      sheet.done.then(committed => { if (!committed) profile.focus(); });
    }
    function performProfile(action, current) {
      if (action === "replace") { replaceModel(current); return; }
      if (action === "active") { stage(modelToolbar.profileOp("active", current)); return; }
      if (!action) return;
      const input = el("input", { class: "field", "aria-label": "Profile name", value: action === "rename" ? current : action === "duplicate" ? `${current} copy` : "" });
      const content = el("div", { class: "plan" });
      if (action !== "delete") content.append(input);
      content.append(el("p", { text: "Changes apply when you review and save." }));
      if (action !== "duplicate") content.append(el("p", { text: "This can invalidate a Z_AGENTS_PROFILE shell override." }));
      zak.sheet({ title: `${action[0].toUpperCase() + action.slice(1)} ${current}`, content, confirm: { label: action[0].toUpperCase() + action.slice(1), danger: action === "delete" }, onConfirm: async c => {
        const name = input.value.trim();
        if (action !== "delete" && !modelToolbar.validProfileName(name, Object.keys(M.candidate.profiles), action === "rename" ? current : null)) {
          c.setStatus("Use a unique name of 1–64 letters, digits, spaces, periods, underscores or hyphens, starting with a letter or digit.", "error"); return { stay: true };
        }
        const op = modelToolbar.profileOp(action, current, name);
        if (!(await stage(op))) { c.setStatus(M.banner?.message || "Draft changed.", "error"); return { stay: true }; }
        setRows(M.candidate); paintPage(); runPreview();
      } });
    }
    const groupFilter = el("select", { class: "field", "aria-label": "Filter by group", title: "Filter by group" });
    groupFilter.addEventListener("change", () => {
      M.groupFilter = groupFilter.value;
      if (M.groupFilter) M.collapsed[M.groupFilter] = false;
      paintBody();
      ui.table.parentElement.scrollTop = 0;
    });
    const profileItems = name => {
      const rules = modelToolbar.profileRules(name, M.data?.config?.activeProfile, M.candidate?.activeProfile, Object.keys(M.candidate?.profiles || {}).length);
      const run = action => { closeProfiles(true); performProfile(action, name); };
      return [
        { label: 'Rename "' + name + '"…', onSelect: () => run("rename") },
        { label: 'Duplicate "' + name + '"…', onSelect: () => run("duplicate") },
        { label: "Replace Model…", onSelect: () => run("replace") },
        { label: "Make Active on Save", disabled: rules.activeDisabled, onSelect: () => run("active") },
        { separator: true },
        { label: 'Delete "' + name + '"…', danger: true, disabled: rules.deleteDisabled, onSelect: () => run("delete") },
      ];
    };
    const profileWrap = el("div", { class: "profile-controls" }, el("span", { class: "muted small", text: "Profile" }),
      el("div", { class: "menu-wrap profile-wrap" }, profile));
    const groupMenu = el("button", { class: "btn", type: "button", title: "Manage Groups", "aria-label": "Manage Groups", on: { click: () => manageGroups("manage") } }, icon("folder"), "Groups…");
    const pins = el("button", { class: "btn", type: "button", text: "Model Pins…", on: { click: openModelPins } });
    const revertBtn = el("button", { class: "btn", type: "button", text: "Revert All", on: { click: revert } });
    const saveBtn = el("button", { class: "btn", "data-review": true, type: "button", text: "Review Changes…", on: { click: openSave } });
    const matches = el("span", { class: "small muted num", role: "status" });
    const filters = el("div", { class: "model-filters" }, el("span", { class: "search-wrap" }, icon("search"), search), groupFilter, seg);
    const listHead = el("div", { class: "model-list-head" }, matches, el("div", { class: "inline" }, pins, groupMenu));
    const tbody = el("tbody");
    const emptyEl = el("p", { class: "table-empty", hidden: true });
    const headers = [["agent", "Agent"], ["inherit", "Inherits"], ["model", "Model chain"]].map(([key, label]) => {
      const button = el("button", { type: "button", class: "models-sort" });
      const th = el("th", { scope: "col" }, button);
      const update = () => {
        const active = M.sort.key === key;
        if (active) th.setAttribute("aria-sort", M.sort.dir === 1 ? "ascending" : "descending");
        else th.removeAttribute("aria-sort");
        button.replaceChildren(document.createTextNode(label));
        if (active) {
          const indicator = icon("chevron");
          indicator.classList.add("models-sort-indicator");
          if (M.sort.dir === 1) indicator.classList.add("ascending");
          button.append(indicator);
        }
      };
      button.addEventListener("click", () => {
        M.sort = { key, dir: M.sort.key === key ? -M.sort.dir : 1 };
        headers.forEach((h) => h.update());
        paintBody();
      });
      update();
      return { th, update };
    });
    const table = el(
      "table",
      { class: "table models-table" },
      el("thead", {}, el("tr", {}, ...headers.map((h) => h.th))),
      tbody
    );
    const banner = el("div", { class: "banner-slot" });
    const main = el("div", { class: "models-main" }, banner, filters, el("div", { class: "group table-scroll" }, table, emptyEl), listHead);
    const inspector = el("aside", { class: "inspector", "aria-label": "Inspector" });
    const state = el("div", { class: "empty" });
    const resizer = zak.resizer({ varName: "--inspector-w", min: 240, max: 560, def: 300, key: "zak.inspector-w", grow: -1, label: "Resize inspector" });

    container.append(
      el(
        "div",
        { class: "toolbar models-toolbar", "data-tauri-drag-region": true },
        el("div", { class: "titles", "data-tauri-drag-region": true }, el("h1", { text: "Agent Models" }), profileStatus),
        profileWrap, el("div", { class: "actions" }, revertBtn, saveBtn)
      ),
      el("div", { class: "models-body" }, state, main, inspector, resizer)
    );
    ui = { root: container, resizer, search, matches, profile, profileWrap, groupFilter, groupMenu, pins, segButtons, revert: revertBtn, save: saveBtn, table, profileStatus, empty: emptyEl, banner, main, inspector, state, rowRefs: {} };
    const constrainPanes = () => {
      if (!container.isConnected) return;
      const root = document.documentElement;
      const { sidebar, inspector } = modelToolbar.paneWidths(window.innerWidth, parseFloat(root.style.getPropertyValue("--sidebar-w")) || 220, parseFloat(root.style.getPropertyValue("--inspector-w")) || 300);
      root.style.setProperty("--sidebar-w", `${sidebar}px`);
      root.style.setProperty("--inspector-w", `${inspector}px`);
    };
    constrainPanes();
    window.addEventListener("resize", constrainPanes, { signal: (() => { const controller = new AbortController(); new MutationObserver((_, observer) => { if (!container.isConnected) { controller.abort(); observer.disconnect(); } }).observe(document.body, { childList: true, subtree: true }); return controller.signal; })() });
    if (M.status === "idle") load(false);
    else paintPage();
  }

  zak.pages.models = { render, state: M };
})();
