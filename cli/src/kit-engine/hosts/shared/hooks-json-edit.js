/**
 * Byte-preserving edits of a Codex hooks.json. Entries are appended at the end of an event array and removed by
 * deleting the owned handler's own bytes, so every other byte of the file stays as it was. Ownership is a property
 * of the handler (the caller's predicate), never a record kept elsewhere.
 */
const WS = " \t\n\r";
const STICKY_SCALAR = /[^,\]}\s]+/y;
const invalid = () => new Error("hooks.json is not valid JSON; resolve it manually");

/** Parse into nodes that carry source offsets. Throws when the text is not valid JSON. */
function scan(text) {
  let i = 0;
  const skip = () => { while (i < text.length && WS.includes(text[i])) i++; };
  const expect = (char) => { skip(); if (text[i] !== char) throw invalid(); i++; };
  function string() {
    const start = i++;
    while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
    if (i >= text.length) throw invalid();
    return { start, end: ++i, value: JSON.parse(text.slice(start, i)) };
  }
  function value() {
    skip();
    const start = i, char = text[i];
    if (char === "{" || char === "[") {
      const close = char === "{" ? "}" : "]", items = [];
      i++; skip();
      if (text[i] === close) i++;
      else for (;;) {
        skip();
        let key;
        if (char === "{") { if (text[i] !== '"') throw invalid(); key = string(); expect(":"); }
        const node = value();
        items.push({ key: key && key.value, start: key ? key.start : node.start, end: node.end, node });
        skip();
        if (text[i] === ",") { i++; continue; }
        expect(close);
        break;
      }
      return { type: char === "{" ? "object" : "array", start, end: i, items };
    }
    if (char === '"') return { type: "string", start, end: string().end };
    STICKY_SCALAR.lastIndex = i;
    const match = STICKY_SCALAR.exec(text);
    if (!match) throw invalid();
    JSON.parse(match[0]);
    i += match[0].length;
    return { type: "scalar", start, end: i };
  }
  const root = value();
  skip();
  if (i !== text.length) throw invalid();
  return root;
}
const parse = (text) => { try { return scan(text); } catch (error) { throw error.message.startsWith("hooks.json") ? error : invalid(); } };

const lineIndent = (text, pos) => /^[ \t]*/.exec(text.slice(text.lastIndexOf("\n", pos - 1) + 1))[0];
const splice = (text, from, to, insert = "") => text.slice(0, from) + insert + text.slice(to);

/**
 * Insert a value (arrays) or `"key": value` (objects) as the container's last item. Into an empty container the
 * item goes before the existing interior whitespace, which stays byte for byte, so removal restores it.
 */
function appendItem(text, container, render, unit) {
  const { items } = container;
  if (!items.length) {
    const multi = text.slice(container.start + 1, container.end - 1).includes("\n"), child = lineIndent(text, container.start) + unit;
    return splice(text, container.start + 1, container.start + 1, multi ? `\n${child}${render(child, true)}` : render("", false));
  }
  const lead = text.slice(container.start + 1, items[0].start), multi = lead.includes("\n");
  return splice(text, items.at(-1).end, items.at(-1).end, `,${lead}${render(multi ? lead.slice(lead.lastIndexOf("\n") + 1) : "", multi)}`);
}
function removeItem(text, container, index) {
  const { items } = container;
  if (items.length === 1) return splice(text, container.start + 1, items[0].end);
  return index ? splice(text, items[index - 1].end, items[index].end) : splice(text, items[0].start, items[1].start);
}

const pretty = (value, indent, multi, unit) => multi ? JSON.stringify(value, null, unit).replaceAll("\n", `\n${indent}`) : JSON.stringify(value);
/** The one member with this key. Duplicate keys are refused: an edit to the first would hide behind the last. */
function memberOf(container, key) {
  const found = container.items.filter((item) => item.key === key);
  if (found.length > 1) throw new Error(`hooks.json has duplicate "${key}" keys; resolve it manually`);
  return found[0];
}
const checkKeys = (container) => { if (container.type === "object") for (const item of container.items) memberOf(container, item.key); };
const unitOf = (text, root) => {
  const lead = root.items.length ? text.slice(root.start + 1, root.items[0].start) : "";
  return lead.includes("\n") && lead.slice(lead.lastIndexOf("\n") + 1) || "  ";
};
const isOwnedAt = (text, item, isOwned) => { try { return isOwned(JSON.parse(text.slice(item.start, item.end))); } catch { return false; } };
const handlersOf = (group) => { const member = group.type === "object" && memberOf(group, "hooks"); return member?.node.type === "array" ? member.node : null; };
const ownedIndexes = (text, handlers, isOwned) => handlers.items.flatMap((item, index) => isOwnedAt(text, item, isOwned) ? [index] : []);
const rootObject = (text) => {
  const root = parse(text);
  if (root.type !== "object") throw new Error("hooks.json is not a JSON object; resolve it manually");
  checkKeys(root);
  return root;
};

/**
 * Drop the owned handlers after the first `keep` of them; null when there is nothing to drop. A matcher group goes
 * with its last handler only when it holds nothing but `hooks`, the one key the kit writes for a group.
 */
function dropOwned(text, array, isOwned, keep) {
  let seen = 0;
  for (const [index, group] of array.items.entries()) {
    const handlers = handlersOf(group.node);
    if (!handlers) continue;
    for (const at of ownedIndexes(text, handlers, isOwned)) {
      if (seen++ < keep) continue;
      return handlers.items.length === 1 && group.node.items.every((item) => item.key === "hooks") ? removeItem(text, array, index) : removeItem(text, handlers, at);
    }
  }
  return null;
}
/** Rewrite the first owned handler's command string in place; null when it already holds `command`. */
function retarget(text, array, isOwned, command) {
  for (const group of array.items) {
    const handlers = handlersOf(group.node);
    const at = handlers ? ownedIndexes(text, handlers, isOwned)[0] : undefined;
    if (at === undefined) continue;
    const { node } = memberOf(handlers.items[at].node, "command");
    return JSON.parse(text.slice(node.start, node.end)) === command ? null : splice(text, node.start, node.end, JSON.stringify(command));
  }
  return null;
}
/**
 * Refuse an event array the edit could misread: an entry that is not an object, a group whose `hooks` is not an array,
 * a handler that is not an object, or a duplicate key in a group or handler (`JSON.parse` would keep the last one).
 */
function checkGroups(array, event) {
  const bad = (what) => new Error(`hooks.json ${event} has ${what}; resolve it manually`);
  const object = (node, what) => { if (node.type !== "object") throw bad(`${what} that is not an object`); checkKeys(node); return node; };
  for (const { node } of array.items) {
    const handlers = memberOf(object(node, "an entry"), "hooks")?.node;
    if (handlers && handlers.type !== "array") throw bad("a group whose hooks is not an array");
    for (const handler of handlers?.items ?? []) object(handler.node, "a handler");
  }
}
const eventArray = (root, event) => {
  const hooks = memberOf(root, "hooks")?.node;
  if (hooks) { if (hooks.type !== "object") throw new Error("hooks.json hooks is not an object; resolve it manually"); checkKeys(hooks); }
  const member = hooks && memberOf(hooks, event);
  if (member && member.node.type !== "array") throw new Error(`hooks.json ${event} is not an array; resolve it manually`);
  if (member) checkGroups(member.node, event);
  return { hooks, member };
};

/** The events under which the file holds an owned handler. */
function ownedEvents(text, events, isOwned) {
  const root = rootObject(text);
  return events.filter((event) => { const { member } = eventArray(root, event); return !!member && dropOwned(text, member.node, isOwned, 0) !== null; });
}

/**
 * Make every entry present exactly once. A missing entry is appended at the end of its event array. Surplus owned
 * handlers are dropped, keeping the first one's position, and that one is repointed in place when its command
 * differs from the entry's owned handler.
 * @param {string|null} text  current file text, or null when the file does not exist
 * @returns {{ text: string }}
 */
function addEntries(text, entries, isOwned) {
  const asArrays = () => Object.fromEntries(Object.entries(entries).map(([event, entry]) => [event, [entry]]));
  if (text === null) return { text: JSON.stringify({ hooks: asArrays() }, null, 2) + "\n" };
  let root = rootObject(text);
  const unit = unitOf(text, root);
  if (!memberOf(root, "hooks"))
    return { text: appendItem(text, root, (indent, multi) => `"hooks":${multi ? " " : ""}${pretty(asArrays(), indent, multi, unit)}`, unit) };
  for (const [event, entry] of Object.entries(entries)) {
    let { hooks, member } = eventArray(root, event);
    if (!member)
      text = appendItem(text, hooks, (indent, multi) => `${JSON.stringify(event)}:${multi ? " " : ""}${pretty([entry], indent, multi, unit)}`, unit);
    else {
      for (let next = dropOwned(text, member.node, isOwned, 1); next !== null; next = dropOwned(text, member.node, isOwned, 1)) {
        text = next;
        member = eventArray(rootObject(text), event).member;
      }
      text = dropOwned(text, member.node, isOwned, 0) === null
        ? appendItem(text, member.node, (indent, multi) => pretty(entry, indent, multi, unit), unit)
        : retarget(text, member.node, isOwned, entry.hooks.find(isOwned).command) ?? text;
    }
    root = rootObject(text);
  }
  return { text };
}

/**
 * Remove the kit's own handlers and nothing else. A matcher group goes only when no handler is left in it and it
 * holds no key the kit does not write. Event arrays, the `hooks` object and the file itself always stay, so the
 * result is the user's file without the kit's handlers.
 * @returns {string} the new text
 */
function removeEntries(text, events, isOwned) {
  const step = (event) => { const array = eventArray(rootObject(text), event).member?.node; return array && dropOwned(text, array, isOwned, 0); };
  for (const event of events) for (let next = step(event); next != null; next = step(event)) text = next;
  return text;
}

module.exports = { addEntries, removeEntries, ownedEvents };
