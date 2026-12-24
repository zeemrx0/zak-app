const test = require("node:test");
const assert = require("node:assert/strict");
const { addEntries, removeEntries, ownedEvents } = require("../../src/kit-engine/hosts/shared/hooks-json-edit");

const owned = (handler) => handler?.own === true;
const group = (handlers) => ({ hooks: handlers });
const mine = (command = "x & y") => ({ own: true, command });
const entries = { SessionStart: group([mine()]), SubagentStart: group([mine()]) };
const EVENTS = Object.keys(entries);
const roundTrip = (text) => {
  const added = addEntries(text, entries, owned);
  return { added, restored: removeEntries(added.text, EVENTS, owned) };
};
/** The user's data after an install and an uninstall: what they wrote, plus the kit-free empty event arrays left behind. */
const withEmptyEvents = (text) => {
  const value = JSON.parse(text);
  value.hooks ??= {};
  for (const event of EVENTS) value.hooks[event] ??= [];
  return value;
};

for (const text of [
  "{}",
  "{  }",
  '{"hooks": {"Stop": [\n]}}',
  '{"hooks":{"SessionStart":[{"a":1},{"b":2}]}}',
  '{\n  "hooks": {\n    "Stop": [\n      {"a": "\\u0026"}\n    ]\n  },\n  "x": 1\n}\n',
  '{\n\t"hooks": {\n\t\t"Stop": []\n\t}\n}\n',
  '{\n    "hooks": {\n        "SessionStart": [\n            {"a": 1}\n        ]\n    }\n}',
  '{"other":{"hooks":[]}}',
]) {
  test(`add then remove leaves the user's data and only empty kit-free containers: ${JSON.stringify(text)}`, () => {
    const { added, restored } = roundTrip(text);
    assert.deepEqual(JSON.parse(restored), withEmptyEvents(text));
    const parsed = JSON.parse(added.text);
    assert.deepEqual(parsed.hooks.SessionStart.at(-1), entries.SessionStart);
    assert.deepEqual(parsed.hooks.SubagentStart.at(-1), entries.SubagentStart);
  });
}
test("a file whose event arrays already exist is restored to the exact bytes", () => {
  const text = '{\n  "hooks": {\n    "SessionStart": [\n      {"a": 1}\n    ],\n    "SubagentStart": [  ]\n  },\n  "x": 1\n}\n';
  assert.equal(roundTrip(text).restored, text);
});
test("whitespace around the kit's own insertion survives the round trip", () => {
  for (const [text, spaces] of [["{  }", "  "], ['{"a":1,  "b":[   ]}', "   "]]) {
    const { added, restored } = roundTrip(text);
    assert.ok(added.text.includes(spaces), added.text);
    assert.ok(restored.includes(spaces), restored);
  }
});
test("empty containers that already existed survive, and the file stays valid JSON", () => {
  for (const text of ['{"hooks":{}}\n', '{"hooks": {"SessionStart": [   ], "Stop": [\n]}}', "{\n}\n"]) {
    const { restored } = roundTrip(text);
    assert.deepEqual(JSON.parse(restored), withEmptyEvents(text), text);
    assert.equal(removeEntries(restored, EVENTS, owned), restored, "a second removal changes nothing");
  }
  assert.ok(roundTrip('{"hooks": {"SessionStart": [   ], "Stop": [\n]}}').restored.includes('"SessionStart": [   ]'));
});
test("an event array the kit did not touch stays even when it is empty", () => {
  const text = '{"hooks":{"Stop":[],"SessionStart":[{"a":1}]}}';
  assert.ok(roundTrip(text).restored.startsWith('{"hooks":{"Stop":[],"SessionStart":[{"a":1}]'));
});
test("existing entries keep their order and bytes; appends go last", () => {
  const text = '{\n  "hooks": {\n    "SessionStart": [\n      {"first": 1},\n      {"second": 2}\n    ]\n  }\n}\n';
  const { text: after } = addEntries(text, entries, owned);
  assert.ok(after.startsWith('{\n  "hooks": {\n    "SessionStart": [\n      {"first": 1},\n      {"second": 2},\n      {'));
  assert.deepEqual(JSON.parse(after).hooks.SessionStart.slice(0, 2), [{ first: 1 }, { second: 2 }]);
});
test("a second add changes nothing", () => {
  const first = addEntries(null, entries, owned);
  assert.deepEqual(addEntries(first.text, entries, owned), first);
});
test("a file the kit created stays after removal, with empty kit-free event arrays, and a reinstall restores one handler per event", () => {
  const first = addEntries(null, entries, owned);
  const left = removeEntries(first.text, EVENTS, owned);
  assert.deepEqual(JSON.parse(left), { hooks: { SessionStart: [], SubagentStart: [] } });
  const again = JSON.parse(addEntries(left, entries, owned).text);
  assert.deepEqual(again.hooks, { SessionStart: [entries.SessionStart], SubagentStart: [entries.SubagentStart] });
  assert.deepEqual(JSON.parse(addEntries(left, entries, owned).text), JSON.parse(first.text));
});
test("a kit-created file that gained user entries keeps only the user entries", () => {
  const first = addEntries(null, entries, owned);
  const withUser = addEntries(first.text, { SessionStart: group([{ own: false }]) }, () => false).text;
  const left = JSON.parse(removeEntries(withUser, EVENTS, owned));
  assert.deepEqual(left, { hooks: { SessionStart: [group([{ own: false }])], SubagentStart: [] } });
});
test("a matcher the user added to the kit's group keeps the group, with an empty hooks array", () => {
  for (const extra of [{ matcher: "startup" }, { note: 1 }]) {
    const text = JSON.stringify({ hooks: { SessionStart: [{ ...extra, hooks: [mine()] }], SubagentStart: [group([mine()])] } });
    const left = JSON.parse(removeEntries(text, EVENTS, owned));
    assert.deepEqual(left.hooks, { SessionStart: [{ ...extra, hooks: [] }], SubagentStart: [] });
  }
});
test("a surplus duplicate whose group carries a user key is emptied, not deleted, while the first copy stays", () => {
  const text = JSON.stringify({ hooks: { SessionStart: [group([mine()]), { matcher: "m", hooks: [mine()] }], SubagentStart: [group([mine()])] } });
  const fixed = JSON.parse(addEntries(text, entries, owned).text);
  assert.deepEqual(fixed.hooks.SessionStart, [group([mine()]), { matcher: "m", hooks: [] }]);
});
test("a stale owned command is rewritten in place and surplus copies go, keeping the first one's group and index", () => {
  const user = { own: false, command: "echo user" };
  const text = JSON.stringify({ hooks: { SessionStart: [group([user, mine("old")]), group([mine("older")]), group([user])] } });
  const { text: fixed } = addEntries(text, { SessionStart: group([mine("new")]) }, owned);
  assert.deepEqual(JSON.parse(fixed).hooks.SessionStart, [group([user, mine("new")]), group([user])]);
  assert.equal(fixed, JSON.stringify({ hooks: { SessionStart: [group([user, mine("new")]), group([user])] } }));
});
test("a command that already matches is not rewritten, whatever escapes the file uses", () => {
  const text = '{"hooks":{"SessionStart":[{"hooks":[{"own":true,"command":"x \\u0026 y"}]}]}}';
  assert.equal(addEntries(text, { SessionStart: group([mine()]) }, owned).text, text);
});
test("ownedEvents lists the events whose arrays hold an owned handler", () => {
  const text = '{"hooks":{"SessionStart":[{"hooks":[{"own":true,"command":"c"}]}],"SubagentStart":[{"hooks":[{"own":false}]}]}}';
  assert.deepEqual(ownedEvents(text, EVENTS, owned), ["SessionStart"]);
  assert.deepEqual(ownedEvents("{}", EVENTS, owned), []);
});
test("removal takes only the kit handler out of a group that also holds a user handler", () => {
  const text = '{\n  "hooks": {\n    "SessionStart": [\n      {"matcher": "x", "hooks": [{"own": true, "command": "a"}, {"own": false, "command": "user"}]}\n    ]\n  }\n}\n';
  const left = removeEntries(text, EVENTS, owned);
  assert.deepEqual(JSON.parse(left).hooks.SessionStart, [{ matcher: "x", hooks: [{ own: false, command: "user" }] }]);
  assert.equal(left, text.replace('{"own": true, "command": "a"}, ', ""));
});
test("a group the kit wrote goes with its last handler, and a group with a matcher stays emptied", () => {
  const text = '{"hooks":{"SessionStart":[{"hooks":[{"own":true},{"own":true}]},{"matcher":"m","hooks":[{"own":true}]},{"hooks":[{"own":false}]}]}}';
  assert.deepEqual(JSON.parse(removeEntries(text, EVENTS, owned)).hooks.SessionStart, [{ matcher: "m", hooks: [] }, { hooks: [{ own: false }] }]);
});
test("a kit entry is not added twice when a user handler shares its group", () => {
  const text = '{"hooks":{"SessionStart":[{"hooks":[{"own":false},{"own":true,"command":"x & y"}]}]}}';
  const { text: after } = addEntries(text, { SessionStart: group([mine()]) }, owned);
  assert.equal(after, text);
});
test("invalid or wrongly shaped files are rejected with a hooks.json message", () => {
  for (const bad of ["{ not json", "", "[]", '{"hooks":[]}', '{"hooks":{"SessionStart":{}}}', '{"a":1} trailing'])
    assert.throws(() => addEntries(bad, entries, owned), /hooks\.json/, bad);
});
test("duplicate keys on the edited path are refused instead of editing the first member", () => {
  for (const dup of [
    '{"hooks":{"SessionStart":[]},"hooks":{}}',
    '{"hooks":{"SessionStart":[],"SessionStart":[{"a":1}]}}',
    '{"hooks":{"SessionStart":[{"hooks":[{"own":false}],"hooks":[]}]}}',
    '{"x":1,"x":2,"hooks":{}}',
  ]) {
    assert.throws(() => addEntries(dup, entries, owned), /hooks\.json has duplicate ".+" keys/, dup);
    assert.throws(() => removeEntries(dup, EVENTS, owned), /hooks\.json has duplicate/, dup);
  }
});
