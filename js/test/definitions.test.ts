// The developer layer's parts that need no front: the naming of facts, the exact reading of the definitions file, the declarations it makes,
// and the commands a deploy's steps ask for. That the engine reads these bytes as the SDK writes them is proved against a running front
// (the deploy over real HTTP), as the rest of the SDK's bytes are; these tests hold what is decided here.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  actionOf,
  attributeOf,
  CARRIED,
  carriedFacts,
  called,
  compileDefinitions,
  declarationFields,
  DefinitionsUnreadable,
  emptyContent,
  encode,
  ExactJsonUnreadable,
  FactNameMalformed,
  hash,
  idBytes,
  issueId,
  Operation,
  parseExact,
  putDeclaration,
  toHex,
  TextClass,
  used,
  value,
  FactDeclaration,
  OriginKey,
  Signer,
  signCommandUnder,
} from "../src/index.js";
import { Put } from "../src/bytes.js";

const PROJECT = issueId();

function fileOf(facts: readonly string[]): string {
  return `{"kinds":[{"name":"Note","atom":"entity","access":"open","state":"status","first":"draft","steps":[],"facts":[${facts.join(",")}]}]}`;
}

const STATUS = '{"name":"status","sensitive":false,"required":true,"limits":{"type":"text","shortest":1,"longest":40,"format":["letter","space"],"choices":{"only":["published","draft"]}}}';
const PRICE = '{"name":"price","sensitive":false,"required":false,"limits":{"type":"amount","least":0,"most":9223372036854775807}}';

test("a fact name is one id in one project: the same name gives the same id, another name or project another, and a malformed name is refused", () => {
  const price = attributeOf(PROJECT, "price");
  assert.equal(attributeOf(PROJECT, "price"), price);
  assert.notEqual(attributeOf(PROJECT, "stock"), price);
  assert.notEqual(attributeOf(issueId(), "price"), price);
  assert.equal(price.charAt(14), "7", "a version 7 id");
  for (const bad of ["", "Price", "1price", "pri ce", "price-1", "a".repeat(65)]) {
    assert.throws(() => attributeOf(PROJECT, bad), FactNameMalformed, bad);
  }
  assert.doesNotThrow(() => attributeOf(PROJECT, "a".repeat(64)));
});

test("the exact reader keeps a 64-bit whole number whole, and refuses what the file does not take", () => {
  assert.deepEqual(parseExact('{"a":[9223372036854775807,-9223372036854775808,0,"x",true,null]}'), { a: [9223372036854775807n, -9223372036854775808n, 0n, "x", true, null] });
  for (const bad of ["1.5", "1e3", "01", "[1,]", '{"a":1,"a":2}', "{", '"open', "1 2", "-"]) {
    assert.throws(() => parseExact(bad), ExactJsonUnreadable, bad);
  }
});

test("the definitions make each fact's declaration as the front's compile does: the name's attribute, the need and the limits by type", () => {
  const defined = compileDefinitions(PROJECT, fileOf([STATUS, PRICE]));
  assert.deepEqual(
    defined.declarations.map((each) => each.attribute),
    [attributeOf(PROJECT, "status"), attributeOf(PROJECT, "price")],
    "each attribute once, in the order the file first names them",
  );
  const [status, price] = defined.declarations;
  assert.deepEqual(status, {
    attribute: attributeOf(PROJECT, "status"),
    need: "required",
    limits: { type: "text", shortest: 1n, longest: 40n, format: [TextClass.Letter, TextClass.Space], allowed: ["published", "draft"] },
  });
  assert.deepEqual(price, { attribute: attributeOf(PROJECT, "price"), need: "optional", limits: { type: "amount", least: 0n, most: 9223372036854775807n } });
  assert.deepEqual(
    defined.kinds.map((kind) => ({ name: kind.name, facts: kind.facts.map((fact) => fact.name) })),
    [{ name: "Note", facts: ["status", "price"] }],
  );
});

test("a name two kinds write is one declaration when their limits agree, and refused when they differ", () => {
  const second = (limits: string) => `{"name":"Task","atom":"entity","access":"open","state":"status","first":"todo","steps":[],"facts":[${limits}]}`;
  const same = `{"kinds":[{"name":"Note","atom":"entity","access":"open","state":"status","first":"draft","steps":[],"facts":[${PRICE}]},${second(PRICE)}]}`;
  assert.equal(compileDefinitions(PROJECT, same).declarations.length, 1);
  const other = PRICE.replace("9223372036854775807", "100");
  const differs = `{"kinds":[{"name":"Note","atom":"entity","access":"open","state":"status","first":"draft","steps":[],"facts":[${PRICE}]},${second(other)}]}`;
  assert.throws(() => compileDefinitions(PROJECT, differs), (failure: Error) => failure instanceof DefinitionsUnreadable && failure.message.includes("other limits or another need"));
});

test("every limits type is read, and a file the SDK cannot read is refused naming the field", () => {
  const types = [
    '{"type":"time","earliest":0,"latest":100}',
    '{"type":"yes_no","low":0,"high":1}',
    '{"type":"bytes","shortest":0,"longest":8}',
    '{"type":"number","least":-5,"most":5}',
    '{"type":"decimal","scale":2,"least":0,"most":100000}',
    '{"type":"text","shortest":0,"longest":9,"format":["digit","punctuation"],"choices":"any"}',
  ];
  const facts = types.map((limits, at) => `{"name":"f${at}","sensitive":true,"required":false,"limits":${limits}}`);
  const defined = compileDefinitions(PROJECT, fileOf(facts));
  assert.deepEqual(
    defined.declarations.map((each) => each.limits.type),
    ["time", "yesNo", "bytes", "number", "decimal", "text"],
  );
  assert.deepEqual(defined.declarations[1]?.limits, { type: "yesNo", allowed: "either" });
  assert.deepEqual(defined.declarations[5]?.limits, { type: "text", shortest: 0n, longest: 9n, format: [TextClass.Digit, TextClass.Punctuation] });
  const refused: Array<readonly [string, string]> = [
    [fileOf(['{"name":"a","sensitive":false,"required":false,"limits":{"type":"colour"}}']), "kinds[0].facts[0].limits.type"],
    [fileOf(['{"name":"a","sensitive":false,"required":false,"limits":{"type":"yes_no","low":0,"high":2}}']), "kinds[0].facts[0].limits"],
    [fileOf(['{"name":"a","sensitive":false,"required":"yes","limits":{"type":"bytes","shortest":0,"longest":1}}']), "required"],
    ['{"kinds":{}}', "file.kinds"],
    ["[]", "file"],
  ];
  for (const [text, field] of refused) {
    assert.throws(() => compileDefinitions(PROJECT, text), (failure: Error) => failure instanceof DefinitionsUnreadable && failure.field.includes(field), field);
  }
});

function text(allowed: readonly string[] | null): FactDeclaration {
  const base = { type: "text" as const, shortest: 0n, longest: 9n, format: [TextClass.Letter] };
  return { attribute: attributeOf(PROJECT, "status"), need: "optional", limits: allowed === null ? base : { ...base, allowed } };
}

test("a text's allowed values are part of its declaration, in the engine's order, each once", () => {
  const bytesOf = (declaration: FactDeclaration) => toHex(putBytes(declaration));
  const hashOf = (declaration: FactDeclaration) => JSON.stringify(declarationFields(declaration).map((each) => (each.case === "bytes" ? toHex(each.bytes) : each.case === "int" ? each.number.toString() : each.case)));
  assert.equal(hashOf(text(["b", "a"])), hashOf(text(["a", "b"])), "the order given is not the order kept");
  assert.equal(hashOf(text(["a", "a", "b"])), hashOf(text(["a", "b"])), "a value stated twice is kept once");
  assert.notEqual(hashOf(text(["a", "b"])), hashOf(text(null)), "stating the values changes the declaration");
  assert.notEqual(hashOf(text(["a"])), hashOf(text(["a", "b"])));
  assert.equal(bytesOf(text(["b", "a"])), bytesOf(text(["a", "b"])));
  assert.notEqual(bytesOf(text(["a"])), bytesOf(text(null)));
  // The stored form, after the format's bits: the case 2 (only these), their count, then each text with its length, in byte order.
  const only = putBytes(text(["é", "a"]));
  const tail = Buffer.from(only).subarray(-(8 + 8 + (8 + 1) + (8 + 2)));
  assert.equal(toHex(tail), toHex(Buffer.concat([u64(2), u64(2), u64(1), Buffer.from("a"), u64(2), Buffer.from("é")])));
});

function u64(number: number): Buffer {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64BE(BigInt(number));
  return bytes;
}

function putBytes(declaration: FactDeclaration): Uint8Array {
  const put = new Put();
  putDeclaration(put, declaration);
  return put.done();
}

const BODY = Uint8Array.of(1, 2, 3, 4);

test("the facts an act carries a version by are the six the engine states, in its order, and a move adds the declaring act", () => {
  const version = { project: PROJECT, kind: "Note", version: 3n, class: 1n, body: BODY };
  const declared = carriedFacts({ case: "declared" }, version);
  assert.deepEqual(
    declared.map((each) => each.attribute),
    [CARRIED.act, CARRIED.project, CARRIED.name, CARRIED.version, CARRIED.class, CARRIED.body],
  );
  assert.deepEqual(declared[0]?.value, value.number(1n));
  assert.deepEqual(declared[1]?.value, value.bytes(idBytes(PROJECT)));
  assert.deepEqual(declared[2]?.value, value.text("Note"));
  assert.deepEqual(declared[3]?.value, value.number(3n));
  assert.deepEqual(declared[4]?.value, value.number(1n));
  assert.deepEqual(declared[5]?.value, value.bytes(BODY));
  const declaring = Uint8Array.of(9, 9);
  const moved = carriedFacts({ case: "moved", declaring }, version);
  assert.equal(moved.length, 7);
  assert.deepEqual(moved[0]?.value, value.number(2n));
  assert.equal(moved[6]?.attribute, CARRIED.declaring);
  assert.deepEqual(moved[6]?.value, value.bytes(declaring));
});

test("an act that states the act number declares a version: one operation, Declare, and no other part is needed", () => {
  const content = { ...emptyContent("declares Note version 3"), actionFacts: carriedFacts({ case: "declared" }, { project: PROJECT, kind: "Note", version: 3n, class: 1n, body: BODY }) };
  assert.deepEqual(used(content), [Operation.Declare]);
  assert.equal(called(content), Operation.Declare);
  assert.deepEqual(used(emptyContent("nothing")), []);
});

test("the action's facts are in the command's hash and its stored bytes, so changing one changes both, and a signed command is the same bytes under the same claim", async () => {
  const key = await OriginKey.generate();
  const place = { organization: PROJECT, origin: issueId(), keyId: issueId(), agent: issueId(), action: issueId() };
  const signer = new Signer(key, place);
  const base = emptyContent("declares Note version 3");
  const version = { project: PROJECT, kind: "Note", version: 3n, class: 1n, body: BODY };
  const content = { ...base, actionFacts: carriedFacts({ case: "declared" }, version) };
  const changed = { ...base, actionFacts: carriedFacts({ case: "declared" }, { ...version, body: Uint8Array.of(1, 2, 3, 5) }) };
  assert.notEqual(toHex(hash(content)), toHex(hash(base)));
  assert.notEqual(toHex(hash(content)), toHex(hash(changed)));
  const claim = issueId();
  const one = signCommandUnder(signer, content, claim);
  const again = signCommandUnder(signer, content, claim);
  assert.equal(toHex(one.bytes), toHex(again.bytes));
  assert.equal(one.operation, Operation.Declare);
  const proven = signer.proveCommandUnder(claim, hash(content), actionOf(Operation.Declare));
  const stored = encode(content, proven);
  const bare = encode(base, proven);
  assert.ok(stored.length > bare.length, "the six facts are stored");
  const needle = Buffer.from(idBytes(CARRIED.act));
  assert.ok(Buffer.from(stored).includes(needle), "the act number's attribute is in the stored bytes");
  assert.ok(!Buffer.from(bare).includes(needle));
  assert.ok(Buffer.from(stored).includes(Buffer.from("Note")), "the kind's name is in the stored bytes");
});
