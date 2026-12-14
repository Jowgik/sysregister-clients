// A fact marked unique on the fact itself (crates/front/src/definitions.rs, commit 394e40c8): `"unique": "exact"` or `"ignoring_case"`. The file's
// per-fact word is read into the fact and into the kind's unique names, in the file's order; a word that is neither is refused here, naming the
// field, and the kind-level list is no longer read.

import assert from "node:assert/strict";
import { test } from "node:test";
import { compileDefinitions, DefinitionsUnreadable, issueId, uniqueFactsOf } from "../src/index.js";

const PROJECT = issueId();

const TEXT = '{"type":"text","shortest":1,"longest":40,"format":["letter","space"],"choices":"any"}';

function fact(name: string, unique: string | null): string {
  const word = unique === null ? "" : `,"unique":${unique}`;
  return `{"name":"${name}","sensitive":false,"required":false,"limits":${TEXT}${word}}`;
}

function fileOf(title: string | null, code: string | null): string {
  return `{"kinds":[{"name":"Note","atom":"entity","access":"open","state":"status","first":"draft","steps":[],"facts":[${fact("status", null)},${fact("title", title)},${fact("code", code)}]}]}`;
}

test("a fact that writes no unique is not unique", () => {
  const defined = compileDefinitions(PROJECT, fileOf(null, null));
  assert.deepEqual(defined.kinds[0]?.unique, []);
  assert.deepEqual(uniqueFactsOf(defined, "Note"), []);
});

test("a fact that writes exact or ignoring_case is unique by it, in the file's order", () => {
  const defined = compileDefinitions(PROJECT, fileOf('"ignoring_case"', '"exact"'));
  assert.deepEqual(defined.kinds[0]?.unique, ["title", "code"]);
  assert.deepEqual(
    uniqueFactsOf(defined, "Note").map((each) => [each.name, each.unique]),
    [
      ["title", "ignoring_case"],
      ["code", "exact"],
    ],
  );
});

test("a unique word that is neither is refused naming the field", () => {
  assert.throws(() => compileDefinitions(PROJECT, fileOf('"folded"', null)), (error: Error) => error instanceof DefinitionsUnreadable && error.field === "kinds[0].facts[1].unique");
  assert.throws(() => compileDefinitions(PROJECT, fileOf("true", null)), DefinitionsUnreadable);
});
