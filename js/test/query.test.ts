// The query of a kind's units (crates/front/src/query.rs): the exact JSON text the SDK builds from `where`, `order`, `limit` and `after`,
// each value typed by its fact's declaration, the refusals the SDK makes before it asks, and the hash the proof signs. That the front reads
// this text and answers pages is proved over real HTTP by crates/front/tests/units_query; these tests hold what is decided here.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  amount,
  Asked,
  compileDefinitions,
  DeveloperAsked,
  FactValueMismatch,
  issueId,
  MOST_PER_PAGE,
  queryHash,
  queryText,
  QueryFactNotInKind,
  QueryFactSensitive,
  QueryLimitOutside,
  QueryOrderNotOne,
  readNamedHash,
  toHex,
} from "../src/index.js";

const PROJECT = issueId();
const text = (name: string, sensitive: boolean): string =>
  `{"name":"${name}","sensitive":${sensitive},"required":false,"limits":{"type":"text","shortest":1,"longest":40,"format":["letter","space"],"choices":"any"}}`;
const PRICE = '{"name":"price","sensitive":false,"required":false,"limits":{"type":"amount","least":0,"most":100000000}}';
const YEAR = '{"name":"year","sensitive":false,"required":false,"limits":{"type":"number","least":1900,"most":2100}}';
const DEFINED = compileDefinitions(
  PROJECT,
  `{"kinds":[{"name":"Car","atom":"entity","access":"open","state":"color","first":"red","steps":[],"facts":[${text("color", false)},${PRICE},${YEAR},${text("owner", true)}]}]}`,
);

test("a filter is an equals or a range, each value typed by the fact's declaration, and the text is the front's JSON", () => {
  const built = queryText(PROJECT, "Car", { where: { color: "red", price: { gte: 1000, lt: 5000 }, year: 2005 }, order: { price: "desc" }, limit: 20 }, DEFINED);
  assert.equal(
    built,
    `{"project":"${PROJECT}","where":[` +
      `{"fact":"color","op":"eq","value":{"type":"text","value":"red"}},` +
      `{"fact":"price","op":"gte","value":{"type":"amount","value":1000}},` +
      `{"fact":"price","op":"lt","value":{"type":"amount","value":5000}},` +
      `{"fact":"year","op":"eq","value":{"type":"number","value":2005}}],` +
      `"order":{"fact":"price","desc":true},"limit":20}`,
  );
  assert.equal(queryText(PROJECT, "Car", {}, DEFINED), `{"project":"${PROJECT}","where":[]}`);
  assert.equal(queryText(PROJECT, "Car", { after: "abc" }, DEFINED), `{"project":"${PROJECT}","where":[],"after":"abc"}`);
  assert.match(queryText(PROJECT, "Car", { where: { price: { lte: amount(9223372036854775807n) } } }, DEFINED), /"value":9223372036854775807\}/, "a bigint is written whole");
});

test("a value of another type than the fact's, a fact the kind lacks, a sensitive fact, two orders and a limit outside are refused before the front is asked", () => {
  assert.throws(() => queryText(PROJECT, "Car", { where: { price: amount(5) , year: amount(1) } }, DEFINED), FactValueMismatch);
  assert.throws(() => queryText(PROJECT, "Car", { where: { wheels: 2 } }, DEFINED), QueryFactNotInKind);
  assert.throws(() => queryText(PROJECT, "Car", { order: { wheels: "asc" } }, DEFINED), QueryFactNotInKind);
  assert.throws(() => queryText(PROJECT, "Car", { where: { owner: "sara" } }, DEFINED), QueryFactSensitive);
  assert.throws(() => queryText(PROJECT, "Car", { order: { owner: "asc" } }, DEFINED), QueryFactSensitive);
  assert.throws(() => queryText(PROJECT, "Car", { order: { price: "asc", year: "asc" } }, DEFINED), QueryOrderNotOne);
  for (const limit of [0, -1, 1.5, MOST_PER_PAGE + 1]) {
    assert.throws(() => queryText(PROJECT, "Car", { limit }, DEFINED), QueryLimitOutside, String(limit));
  }
});

test("the proof signs the wall, the kind and the query's exact text under its own number, so no read of the kind's units by name is this read", () => {
  const wall = issueId();
  const body = queryText(PROJECT, "Car", { limit: 5 }, DEFINED);
  assert.equal(DeveloperAsked.Query, 14);
  assert.equal(toHex(queryHash(wall, "Car", body)), toHex(queryHash(wall, "Car", body)));
  assert.notEqual(toHex(queryHash(wall, "Car", body)), toHex(queryHash(wall, "Car", queryText(PROJECT, "Car", { limit: 6 }, DEFINED))));
  assert.notEqual(toHex(queryHash(wall, "Car", body)), toHex(queryHash(wall, "Bike", body)));
  assert.notEqual(toHex(queryHash(wall, "Car", body)), toHex(readNamedHash(Asked.Units, wall, "Car")));
});
