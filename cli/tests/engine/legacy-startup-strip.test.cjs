const test = require("node:test");
const assert = require("node:assert/strict");
const { stripSpan } = require("../../src/kit-engine/hosts/shared/legacy-startup-strip");
const { hashBytes } = require("../../src/kit-engine/core/install-lock");

const NAME = "z:codex:general";
const span = (name, body = "guide") => `<!-- ${name}:begin -->\n${body}\n<!-- ${name}:end -->\n`;
const hashOf = (text) => hashBytes(Buffer.from(text));
const strip = (text, name = NAME, hash = hashOf(span(name))) => stripSpan(Buffer.from(text), name, hash);

for (const user of ["", "user\n", "user\r\n", "﻿User\r\né\n"]) {
  test(`a span whose bytes match the recorded hash is removed and the other bytes stay intact: ${JSON.stringify(user)}`, () => {
    const result = strip(user + span(NAME) + "tail\n");
    assert.deepEqual([result.removed, result.problem], [true, null]);
    assert.deepEqual(result.bytes, Buffer.from(user + "tail\n"));
  });
}
test("a span that differs from the recorded bytes by one character is left, with a problem", () => {
  const text = `user\n${span(NAME, "guide edited")}`;
  const result = strip(text);
  assert.equal(result.removed, false);
  assert.match(result.problem, /differs from the bytes the installer recorded/);
  assert.deepEqual(result.bytes, Buffer.from(text));
});
test("another span's markers inside the span change its bytes, so the span stays and every byte is kept", () => {
  const text = `before\n${span(NAME, "x\n<!--ours:begin-->\nmine\n<!--ours:end-->")}after\n`;
  const result = strip(text);
  assert.equal(result.removed, false);
  assert.deepEqual(result.bytes, Buffer.from(text));
});
test("foreign spans and user text around the removed span stay byte-identical", () => {
  const foreign = "<!-- codebase-memory-mcp:start -->\nkeep me\n<!-- codebase-memory-mcp:end -->\n";
  const result = strip(`intro\n${foreign}${span(NAME)}middle\n`);
  assert.equal(result.bytes.toString(), `intro\n${foreign}middle\n`);
});
test("text without the markers is returned unchanged with a problem", () => {
  const result = strip("plain\n<!-- other:begin -->\n");
  assert.deepEqual([result.removed, result.problem], [false, `no ${NAME} markers were found`]);
});
test("unpaired, repeated, misplaced or truncated markers leave every byte untouched", () => {
  const good = span(NAME);
  for (const bad of [
    `<!-- ${NAME}:begin -->\nuser`,
    `<!-- ${NAME}:end -->\n`,
    `<!-- ${NAME}:end -->\n<!-- ${NAME}:begin -->\n`,
    `x${good}`,
    good.slice(0, -1),
    good + good,
    good + `<!-- ${NAME}:begin -->\nstray\n`,
  ]) {
    const result = strip(bad, NAME, hashOf(good));
    assert.ok(result.problem, JSON.stringify(bad));
    assert.equal(result.removed, false);
    assert.deepEqual(result.bytes, Buffer.from(bad));
  }
});
test("markers of a differently named span are never recognized, even when they are unpaired", () => {
  const text = `<!-- z:codex:other:begin -->\nunfinished\n${span("z:codex:third")}`;
  const result = strip(text);
  assert.equal(result.removed, false);
  assert.deepEqual(result.bytes, Buffer.from(text));
});
