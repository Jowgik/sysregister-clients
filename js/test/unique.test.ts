// A kind's unique facts, the parts that need no front: the file's `unique` list read into the kind, the facts it names, and the refusal
// the engine answers a held value with, read as its own code. That the front and the engine judge the list and the values is proved over
// real HTTP by crates/front/tests/def_unique.

import assert from "node:assert/strict";
import { test } from "node:test";
import { compileDefinitions, DefinitionsUnreadable, FACT_VALUE_REPEATED, isUniqueListRefused, isValueHeld, issueId, SregRefusal, uniqueFactsOf } from "../src/index.js";

const PROJECT = issueId();

const TEXT = '{"type":"text","shortest":1,"longest":40,"format":["letter","space"],"choices":"any"}';

function fact(name: string): string {
  return `{"name":"${name}","sensitive":false,"required":false,"limits":${TEXT}}`;
}

function fileOf(unique: string | null): string {
  const listed = unique === null ? "" : `,"unique":${unique}`;
  return `{"kinds":[{"name":"Note","atom":"entity","access":"open","state":"status","first":"draft","steps":[],"facts":[${fact("status")},${fact("title")},${fact("code")}]${listed}}]}`;
}

test("a kind that writes no unique list marks no fact unique, and an empty list is the same", () => {
  assert.deepEqual(compileDefinitions(PROJECT, fileOf(null)).kinds[0]?.unique, []);
  assert.deepEqual(compileDefinitions(PROJECT, fileOf("[]")).kinds[0]?.unique, []);
  assert.deepEqual(uniqueFactsOf(compileDefinitions(PROJECT, fileOf(null)), "Note"), []);
});

function marked(name: string, unique: string | null): string {
  const word = unique === null ? "" : `,"unique":${unique}`;
  return `{"name":"${name}","sensitive":false,"required":false,"limits":${TEXT}${word}}`;
}

function fileMarking(title: string | null, code: string | null): string {
  return `{"kinds":[{"name":"Note","atom":"entity","access":"open","state":"status","first":"draft","steps":[],"facts":[${marked("status", null)},${marked("title", title)},${marked("code", code)}]}]}`;
}

test("a kind's unique facts are read in the file's order and name the facts it marks", () => {
  const defined = compileDefinitions(PROJECT, fileMarking('"exact"', '"exact"'));
  assert.deepEqual(defined.kinds[0]?.unique, ["title", "code"]);
  assert.deepEqual(
    uniqueFactsOf(defined, "Note").map((each) => each.name),
    ["title", "code"],
  );
  assert.deepEqual(uniqueFactsOf(defined, "Absent"), []);
});

test("a unique mark that is not a comparison word is refused here, naming the field", () => {
  assert.throws(() => compileDefinitions(PROJECT, fileMarking("1", null)), DefinitionsUnreadable);
  assert.throws(() => compileDefinitions(PROJECT, fileMarking('"title"', null)), (error: Error) => error instanceof DefinitionsUnreadable && error.field === "kinds[0].facts[1].unique");
});

test("the engine's refusal of a held value is told by its code, apart from every other refusal", () => {
  const held = new SregRefusal(FACT_VALUE_REPEATED, 409, { case: "refused", transaction: issueId(), time: 1n });
  assert.equal(isValueHeld(held), true);
  assert.equal(isUniqueListRefused(held), false);
  const other = new SregRefusal("JG1205", 409, { case: "refused", transaction: issueId(), time: 1n });
  assert.equal(isValueHeld(other), false);
  assert.equal(isValueHeld(new Error("JG1213")), false);
  assert.equal(isUniqueListRefused(new SregRefusal("JG1558", 400, { case: "front" })), true);
  assert.equal(isUniqueListRefused(new SregRefusal("JG1559", 400, { case: "front" })), true);
});
