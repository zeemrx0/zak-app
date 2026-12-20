"use strict";
const modelToolbar = {
  newProfileValue: "::new",
  profileSelection(value, current, profiles) {
    if (value === this.newProfileValue) return { profile: current, create: true };
    return { profile: profiles.includes(value) ? value : current, create: false };
  },
  validProfileName(name, profiles, renamed = null) {
    return /^[a-z0-9][a-z0-9 ._-]{0,63}$/i.test(name) && !profiles.some(n => n.toLowerCase() === name.toLowerCase() && n !== renamed);
  },
  groupNameOp(groups, id, name) {
    name = name.trim();
    const current = groups.find(g => g.id === id);
    if (!this.validProfileName(name, groups.map(g => g.name), current?.name)) return null;
    if (current) return { op: "renameGroup", id, name };
    const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "group";
    let next = base, i = 2;
    while (groups.some(g => g.id === next)) next = `${base}-${i++}`;
    return { op: "addGroup", id: next, name };
  },
  groupDestination(groups, id) {
    return groups.find(g => g.id !== id && g.name.toLowerCase() === "other")?.id || groups.find(g => g.id !== id)?.id || "";
  },
  groupDeleteOp(groups, id, moveTo) {
    return groups.length > 1 && groups.some(g => g.id === id) && groups.some(g => g.id === moveTo && g.id !== id) ? { op: "deleteGroup", id, moveTo } : null;
  },
  groupSelectionAfterDelete(groups, id) {
    const index = groups.findIndex(g => g.id === id);
    const remaining = groups.filter(g => g.id !== id);
    return remaining[Math.min(index, remaining.length - 1)]?.id || "";
  },
  paneWidths(viewport, sidebar, inspector, preferred = "inspector") {
    const budget = viewport - 396;
    if (preferred === "sidebar") {
      inspector = Math.max(240, Math.min(560, inspector));
      sidebar = Math.max(160, Math.min(400, sidebar, budget - inspector));
    } else {
      sidebar = Math.max(160, Math.min(400, sidebar, budget - 240));
      inspector = Math.max(240, Math.min(560, inspector, budget - sidebar));
    }
    return { sidebar, inspector };
  },
  groupCount(visible, total) { return visible === total ? String(total) : `${visible} of ${total}`; },
  profileRows(profiles, active, pending, viewed) {
    return Object.keys(profiles || {}).map(name => {
      const isActive = name === active, pendingActive = name === pending && pending !== active;
      return { name, active: isActive, pendingActive, viewed: name === viewed, accessibleName: name + (isActive ? ", active" : pendingActive ? ", active after save" : "") };
    });
  },
  profileOp(action, profile, name) {
    if (action === "active") return { op: "setActiveProfile", profile };
    if (action === "duplicate") return { op: "duplicateProfile", from: profile, name };
    if (action === "rename") return { op: "renameProfile", profile, name };
    return { op: "deleteProfile", profile };
  },
  profileRules(name, active, pending, count) { return { activeDisabled: name === active || name === pending, deleteDisabled: count <= 1 }; },
  menuRules(active, viewed, profileCount, clipboard, memberCount) {
    return { activeDisabled: active === viewed, deleteDisabled: profileCount <= 1, pasteDisabled: clipboard === null, groupChainDisabled: memberCount === 0 };
  },
  clampMenu(x, y, width, height, viewportWidth, viewportHeight) {
    return { x: Math.max(0, Math.min(x, viewportWidth - width)), y: Math.max(0, Math.min(y, viewportHeight - height)) };
  },
};
if (typeof module !== "undefined") module.exports = modelToolbar;
