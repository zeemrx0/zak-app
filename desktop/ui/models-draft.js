"use strict";

const modelDraft = {
  candidateProfile(profile, config, op) {
    if (op.op === "duplicateProfile") return op.name;
    if (op.op === "renameProfile" && op.profile === profile) return op.name;
    if (op.op === "deleteProfile" && op.profile === profile) return config.activeProfile !== profile ? config.activeProfile : Object.keys(config.profiles).find(n => n !== profile);
    return profile;
  },
  profileState(viewed, saved, candidate) {
    return { viewing: viewed, activeOnDisk: saved?.activeProfile || null, activeAfterSave: candidate?.activeProfile || saved?.activeProfile || null };
  },
  refreshView(viewed, state) {
    const profiles = state.config.profiles;
    if (viewed && profiles[viewed]) return { profile: viewed, missing: null };
    const profile = state.config.activeProfile || Object.keys(profiles)[0];
    return { profile: viewed ? profile : (profiles[state.effectiveProfile] ? state.effectiveProfile : profile), missing: viewed || null };
  },
  affectedProfiles(ops, viewed) {
    return [...new Set(ops.flatMap(op => [op.profile, op.from, op.name]).filter(Boolean).concat(viewed || []))];
  },
  previewFailure(draft, status) {
    return { ops: draft.ops, conflict: status === 409 };
  },
  validGroupFilter(filter, groups) { return !filter || groups?.items?.some(g => g.id === filter) ? filter : ""; },
  reviewPreviewOutcome(status) { return status === 200 ? "ok" : status === 409 ? "conflict" : "error"; },
  canSave(draft) { return !draft.invalidEdit && draft.ops.length > 0 && draft.previewRevision === draft.revision && draft.previewOk; },
  append(draft, op) { return { ...draft, ops: [...draft.ops, op], revision: draft.revision + 1 }; },
  revert(draft) { return { ...draft, ops: [], revision: draft.revision + 1 }; },
  dirty(draft) { return draft.ops.length > 0; },
  // The chain comes from the farthest agent on the inherit walk that has a model, so an ancestor replaces the own chain.
  effectiveChain(rows, name) {
    const seen = new Set();
    let model = null, modelFrom = null;
    for (let cur = name; cur && !seen.has(cur) && rows[cur]; cur = rows[cur].inherit) {
      seen.add(cur);
      if (rows[cur].model.length) { model = rows[cur].model; modelFrom = cur; }
    }
    return { model, modelFrom };
  },
  inheritNote(name, hasOwn, from, chain) {
    const edit = "Set Inherit to None to edit the chain.";
    if (!from) return `No inherited agent has a model, so no model is set. ${edit}`;
    if (from === name) return `No inherited agent has a model, so this agent's own saved chain is used: ${chain}. ${edit}`;
    return `Uses the chain inherited from ${from}: ${chain}.${hasOwn ? " This agent's own saved chain is kept but not used." : ""} ${edit}`;
  },
  // Group members that a group chain writes to: those without inherit. Agent names match case-insensitively.
  chainTakers(members, rows) {
    const inheriting = new Set(Object.keys(rows).filter(n => rows[n].inherit).map(n => n.toLowerCase()));
    return members.filter(n => !inheriting.has(n.toLowerCase()));
  },
  groupRows(names, groups, rows, query, filter, groupFilter, searchTerms = {}) {
    const membership = Object.fromEntries(Object.entries(groups.membership || {}).map(([n, id]) => [n.toLowerCase(), id]));
    return groups.items.filter(g => !groupFilter || g.id === groupFilter).map(g => {
      const members = names.filter(n => membership[n.toLowerCase()] === g.id);
      const visible = members.filter(n => (!query || [n, ...(searchTerms[n] || [])].some(term => term.toLowerCase().includes(query.toLowerCase()))) && (filter === "all" || (filter === "configured" ? rows[n] : !rows[n])));
      return { ...g, members, visible };
    }).filter(g => g.visible.length || (!query && filter === "all" && !groupFilter));
  },
  profileSummary(state, pending) {
    const { effective, active, differs, error } = this.indicator(state);
    return [active ? `Active · ${active}` : "", differs ? `Effective · ${effective}` : "",
      pending && pending !== active ? `After save · ${pending}` : "", error].filter(Boolean).join("   /   ");
  },
  toolbarConfig(status, data, candidate) { return status === "ready" && data?.apiVersion === 2 ? candidate || data.config : null; },
  rejectRow(draft, error) {
    const rejected = draft.ops.at(-1);
    if (rejected?.op !== "editAliases") return null;
    return { ops: draft.ops.slice(0, -1), revision: draft.revision + 1, invalidEdit: { name: Object.keys(rejected.edits)[0], error } };
  },
  indicator(state) {
    const effective = state.effectiveProfile || "";
    const active = state.config?.activeProfile || "";
    return { effective, active, error: state.profileError || "", differs: !!effective && effective !== active };
  },
  groupFilterAfterDelete(filter, id) { return filter === id ? "" : filter; },
  focusId(id) { return `models-group-${encodeURIComponent(id)}`; },
  toggle(collapsed, id) { return { ...collapsed, [id]: !collapsed[id] }; },
  groupOp(profile, groupId, agents, model) { return { op: "setGroupChain", profile, groupId, agents: [...agents], model: model.map(x => ({ ...x })) }; },
  replaceOp(profile, from, to, thinking) { return { op: "replaceModel", profile, from, to, ...(thinking ? { thinking } : {}) }; },
  current(draft, token) { return draft.revision === token.revision && draft.profile === token.profile && draft.hash === token.hash; },
};
if (typeof module !== "undefined") module.exports = modelDraft;
