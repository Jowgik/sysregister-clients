// The trigger kind as the SDK writes and reads it: the text the front's file holds for each origin, read back as written, whole numbers
// exact, and a kind that is not the shape refused naming its field.

import assert from "node:assert/strict";
import { test } from "node:test";
import { dueFact, duePeriod, reacting, readTriggerKind, scheduled, signed, TriggerKindUnreadable, writeTriggerKind } from "../src/index.js";
import type { TriggerCallFile, TriggerKind } from "../src/index.js";

const call: TriggerCallFile = { operation: "settle", target: "balance", stated: "amount", sources: [{ parameter: "amount", fact: "amount" }] };

const kinds: readonly TriggerKind[] = [
  { name: "Sale", origin: signed(), facts: [{ name: "amount", sensitive: false }, { name: "note", sensitive: true }] },
  { name: "Late", origin: scheduled("Invoice", dueFact("due_at"), call), facts: [] },
  { name: "Weekly", origin: scheduled("Invoice", duePeriod(4102444800000000n, 9223372036854775807n), call), facts: [] },
  { name: "Settle", origin: reacting("Invoice", call), facts: [{ name: "note", sensitive: false }] },
];

test("a kind of each origin is read back as it was written", () => {
  for (const kind of kinds) {
    assert.deepEqual(readTriggerKind(writeTriggerKind(kind)), kind);
  }
});

test("a whole number of a period is written and read exactly", () => {
  const text = writeTriggerKind(kinds[2] as TriggerKind);
  assert.ok(text.includes("9223372036854775807"));
});

test("the text is the file's shape: the type word and the fields the front reads", () => {
  const text = writeTriggerKind(kinds[3] as TriggerKind);
  assert.equal(
    text,
    '{"name":"Settle","origin":{"type":"reacting","follows":"Invoice","calls":{"operation":"settle","target":"balance","stated":"amount","sources":[{"parameter":"amount","fact":"amount"}]}},"facts":[{"name":"note","sensitive":false}]}',
  );
});

test("an origin of another word, and a missing field, are refused naming the field", () => {
  assert.throws(() => readTriggerKind('{"name":"A","origin":{"type":"timed"},"facts":[]}'), (failure: Error) => failure instanceof TriggerKindUnreadable && (failure as TriggerKindUnreadable).field === "kind.origin.type");
  assert.throws(() => readTriggerKind('{"name":"A","origin":{"type":"signed"}}'), (failure: Error) => failure instanceof TriggerKindUnreadable && (failure as TriggerKindUnreadable).field === "kind.facts");
});
