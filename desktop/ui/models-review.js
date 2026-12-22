"use strict";

// The stored alias of an agent followed by those it inherits from, nearest first.
function aliasLineage(aliases, name) {
  const out = [], seen = new Set();
  while (name && !seen.has(name) && Object.hasOwn(aliases, name)) {
    seen.add(name);
    const value = aliases[name];
    out.push(typeof value === "object" && !Array.isArray(value) ? value : { model: value });
    name = out.at(-1).inherit;
  }
  return out;
}

const modelReview = {
  affectedAgentCount(base, candidate) {
    if (!base || !candidate) return 0;
    const agents = new Set();
    for (const profile of new Set([...Object.keys(base.profiles || {}), ...Object.keys(candidate.profiles || {})])) {
      const a = base.profiles?.[profile]?.aliases || {}, b = candidate.profiles?.[profile]?.aliases || {};
      for (const name of new Set([...Object.keys(a), ...Object.keys(b)])) if (JSON.stringify(a[name]) !== JSON.stringify(b[name])) agents.add(name);
    }
    const a = base.groups?.membership || {}, b = candidate.groups?.membership || {};
    for (const name of new Set([...Object.keys(a), ...Object.keys(b)])) if (a[name] !== b[name]) agents.add(name);
    return agents.size;
  },
  changeCount(base, candidate, ops = []) {
    if (!base || !candidate) return 0;
    const names = Object.fromEntries(Object.keys(base.profiles || {}).map(n => [n, n]));
    for (const op of ops) {
      if (op.op === "renameProfile") for (const key of Object.keys(names)) if (names[key] === op.profile) names[key] = op.name;
      if (op.op === "deleteProfile") for (const key of Object.keys(names)) if (names[key] === op.profile) names[key] = null;
    }
    let count = 0;
    const matched = new Set();
    for (const [original, current] of Object.entries(names)) {
      if (!current || !candidate.profiles?.[current]) { count++; continue; }
      matched.add(current);
      if (original !== current) count++;
      const a = base.profiles[original]?.aliases || {}, b = candidate.profiles[current]?.aliases || {};
      for (const agent of new Set([...Object.keys(a), ...Object.keys(b)])) if (JSON.stringify(a[agent]) !== JSON.stringify(b[agent])) count++;
    }
    count += Object.keys(candidate.profiles || {}).filter(n => !matched.has(n)).length;
    if ((names[base.activeProfile] || base.activeProfile) !== candidate.activeProfile) count++;
    const a = Object.fromEntries((base.groups?.items || []).map(g => [g.id, g.name]));
    const b = Object.fromEntries((candidate.groups?.items || []).map(g => [g.id, g.name]));
    for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) if (a[id] !== b[id]) count++;
    const am = base.groups?.membership || {}, bm = candidate.groups?.membership || {};
    for (const agent of new Set([...Object.keys(am), ...Object.keys(bm)])) if (am[agent] !== bm[agent]) count++;
    return count;
  },
  // The effective chain hides edits to a saved chain that an ancestor's model replaces, so those get their own field.
  savedChange(before, after, agent) {
    const sides = [aliasLineage(before, agent), aliasLineage(after, agent)];
    const models = alias => [alias?.model ?? []].flat();
    const unused = ([own, ...ancestors]) => models(own).length > 0 && ancestors.some(a => models(a).length);
    const [was, is] = sides;
    if (JSON.stringify(was[0]?.model) === JSON.stringify(is[0]?.model) || !(unused(is) || (unused(was) && !models(is[0]).length))) return null;
    return sides.map(lineage => {
      const effort = lineage.find(a => a.thinking)?.thinking || "medium";
      return models(lineage[0]).map(m => typeof m === "string" ? `${m} · ${effort}` : `${m.id} · ${m.thinking || effort}`).join(" → ") || "—";
    });
  },
  build(base, candidate, ops, beforeChains = {}, afterChains = {}) {
    const text = (value, chain) => {
      if (!value) return { model: "—", inherit: "—", active: "—" };
      const alias = typeof value === "object" && !Array.isArray(value) ? value : { model: value };
      const models = alias.model == null ? [] : Array.isArray(alias.model) ? alias.model : [alias.model];
      return { model: chain?.chain ? (chain.chain.map(m => `${m.model} · ${m.effort}`).join(" → ") || "—") : models.map(m => typeof m === "string" ? `${m} · ${alias.thinking || "medium"}` : `${m.id} · ${m.thinking || alias.thinking || "medium"}`).join(" → ") || "—", inherit: alias.inherit || "—", active: alias.active ? (chain?.chain && chain.active === null ? `${alias.active} (unused)` : alias.active) : "—" };
    };
    const profiles = [...new Set([...Object.keys(base.profiles || {}), ...Object.keys(candidate.profiles || {})])].map(name => {
      const before = base.profiles?.[name]?.aliases || {}, after = candidate.profiles?.[name]?.aliases || {};
      const aliases = [...new Set([...Object.keys(before), ...Object.keys(after)])].map(agent => {
        const row = { agent, before: text(before[agent], beforeChains[name]?.[agent]), after: text(after[agent], afterChains[name]?.[agent]) };
        const saved = this.savedChange(before, after, agent);
        if (saved) [row.before.saved, row.after.saved] = saved;
        return row;
      }).filter(x => JSON.stringify(x.before) !== JSON.stringify(x.after));
      return { name, aliases };
    }).filter(p => p.aliases.length);
    const profileChanges = ops.filter(o => ["duplicateProfile", "renameProfile", "deleteProfile", "setActiveProfile"].includes(o.op)).map(o => ({ duplicateProfile: `Created ${o.name} from ${o.from}`, renameProfile: `Renamed ${o.profile} to ${o.name}`, deleteProfile: `Deleted ${o.profile}`, setActiveProfile: `Active profile: ${base.activeProfile} → ${candidate.activeProfile}` })[o.op]);
    const groupName = (config, id) => config.groups?.items?.find(g => g.id === id)?.name || id;
    const groupChanges = ops.filter(o => ["addGroup", "renameGroup", "deleteGroup", "moveAgent"].includes(o.op)).map(o => ({ addGroup: `Added ${o.name}`, renameGroup: `Renamed ${groupName(base, o.id)} to ${o.name}`, deleteGroup: `Deleted ${groupName(base, o.id)}; moved members to ${groupName(candidate, o.moveTo)}`, moveAgent: `Moved ${o.agent} to ${groupName(candidate, o.groupId)}` })[o.op]);
    return { profiles, profileChanges, groupChanges };
  },
};
if (typeof module !== "undefined") module.exports = modelReview;
