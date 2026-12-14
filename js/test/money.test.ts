// Money by currency name against a front that is a script: the currency's id, the definitions file's value, an entry's body, a transfer
// translated by the front and signed over the text it answered under the action of Transfer, the engine's refusal of a move, and the holdings
// of a unit's read as exact whole numbers. That the real front accepts these bytes is the front-backed test's (crates/front/tests/def_transaction),
// which is not run here.

import assert from "node:assert/strict";
import { createPublicKey, verify } from "node:crypto";
import { createServer, IncomingMessage, Server } from "node:http";
import { test } from "node:test";
import {
  attributeOf,
  Claim,
  compileDefinitions,
  DefinitionsUnreadable,
  entryContent,
  EntryEmpty,
  Fields,
  fromBase64,
  holdingsOf,
  Id,
  idBytes,
  isMeasureName,
  issueId,
  SregRefusal,
  KeyFile,
  keyNameOf,
  ledger,
  lookedHash,
  measureIn,
  measureOf,
  MeasureNameMalformed,
  message,
  MoveAmountUnwritable,
  Operation,
  parseExact,
  parseId,
  parseJson,
  SECRET_PREFIX,
  toBase64,
  used,
} from "../src/index.js";

const SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

// Held equal to the front's `Names::measure` by crates/front/tests/def_transaction/definitions.rs, which asserts the same two ids.
const VECTOR_PROJECT = parseId("01950000-0000-7000-8000-000000000a11");
const VECTOR_KRW = parseId("00000000-0000-7d15-90ab-633aa7c2a891");
const VECTOR_USD = parseId("00000000-0000-7299-810f-5d52022ccda7");

const STATUS = `{"name":"status","sensitive":false,"required":true,"limits":{"type":"text","shortest":1,"longest":40,"format":["letter"],"choices":"any"}}`;
const BANK = `{"kinds":[
  {"name":"Account","atom":"entity","access":"open","state":"status","first":"open","steps":[],"facts":[${STATUS}],"value":{"owe":false,"hold":true,"measures":["KRW","USD"]}},
  {"name":"Plain","atom":"entity","access":"open","state":"status","first":"open","steps":[],"facts":[${STATUS}]}]}`;

test("a currency is one id in a project, the vectors are the front's, and no fact's attribute is a measure's", () => {
  assert.equal(measureOf(VECTOR_PROJECT, "KRW"), VECTOR_KRW);
  assert.equal(measureOf(VECTOR_PROJECT, "USD"), VECTOR_USD);
  assert.notEqual(measureOf(VECTOR_PROJECT, "KRW"), measureOf(issueId(), "KRW"));
  assert.notEqual(measureOf(VECTOR_PROJECT, "KRW"), attributeOf(VECTOR_PROJECT, "krw"));
  assert.deepEqual(["KRW", "USD", "A1", "X_Y"].map((each) => isMeasureName(each)), [true, true, true, true]);
  assert.deepEqual(["", "krw", "1KRW", "_KRW", "K RW", "K".repeat(65)].map((each) => isMeasureName(each)), [false, false, false, false, false, false]);
  assert.throws(() => measureOf(VECTOR_PROJECT, "krw"), MeasureNameMalformed);
});

test("the definitions file names each kind's currencies and each currency once", () => {
  const defined = compileDefinitions(VECTOR_PROJECT, BANK);
  assert.deepEqual(
    defined.measures.map((each) => [each.name, each.measure]),
    [
      ["KRW", VECTOR_KRW],
      ["USD", VECTOR_USD],
    ],
  );
  assert.deepEqual(
    defined.kinds.map((kind) => [kind.name, kind.measures.map((each) => each.name)]),
    [
      ["Account", ["KRW", "USD"]],
      ["Plain", []],
    ],
  );
  assert.equal(measureIn(defined, "USD"), VECTOR_USD);
  assert.equal(measureIn(defined, "EUR"), null);
});

test("a currency written in lowercase, and a value with no sides, are refused naming the field", () => {
  assert.throws(
    () => compileDefinitions(VECTOR_PROJECT, BANK.replace(`"KRW","USD"`, `"krw"`)),
    (failure: Error) => failure instanceof DefinitionsUnreadable && failure.field === "kinds[0].value.measures[0]",
  );
  assert.throws(
    () => compileDefinitions(VECTOR_PROJECT, BANK.replace(`"owe":false,"hold":true,`, "")),
    (failure: Error) => failure instanceof DefinitionsUnreadable && failure.field === "kinds[0].value.owe",
  );
});

test("an entry is one content of transfers, each currency its measure, its whole numbers exact, and it calls Transfer", () => {
  const [source, alice] = [issueId(), issueId()];
  const content = entryContent("pays", VECTOR_PROJECT, [
    { currency: "KRW", amount: 1000, from: source, to: alice },
    { currency: "USD", amount: 2n ** 62n, from: source, to: alice },
  ]);
  assert.equal(content.reason, "pays");
  assert.deepEqual(content.transfers, [
    { measure: VECTOR_KRW, amount: 1000n, from: source, to: alice },
    { measure: VECTOR_USD, amount: 2n ** 62n, from: source, to: alice },
  ]);
  assert.deepEqual(used(content), [Operation.Transfer]);
});

test("an entry with no move, a malformed currency and an unwritable amount are refused before anything is sent", () => {
  const [source, alice] = [issueId(), issueId()];
  assert.throws(() => entryContent("nothing", VECTOR_PROJECT, []), EntryEmpty);
  assert.throws(() => entryContent("pays", VECTOR_PROJECT, [{ currency: "won", amount: 1, from: source, to: alice }]), MeasureNameMalformed);
  assert.throws(() => entryContent("pays", VECTOR_PROJECT, [{ currency: "KRW", amount: 2n ** 63n, from: source, to: alice }]), MoveAmountUnwritable);
  assert.throws(() => entryContent("pays", VECTOR_PROJECT, [{ currency: "KRW", amount: 1.5, from: source, to: alice }]), MoveAmountUnwritable);
  assert.throws(() => entryContent("pays", VECTOR_PROJECT, [{ currency: "KRW", amount: 2 ** 53, from: source, to: alice }]), MoveAmountUnwritable);
});

test("the holdings of a unit's read are exact whole numbers", () => {
  const [measure, transaction] = [issueId(), issueId()];
  const answer = parseExact(`{"unit":"${issueId()}","holdings":[{"measure":"${measure}","balance":4611686018427387905,"transaction":"${transaction}"}]}`);
  assert.deepEqual(holdingsOf(answer), [{ measure, balance: 2n ** 62n + 1n, transaction }]);
  assert.throws(() => holdingsOf(parseExact(`{"holdings":[{"measure":"${measure}","balance":"7","transaction":"${transaction}"}]}`)));
});

interface Seen {
  readonly method: string;
  readonly path: string;
  readonly body: string;
}

interface Reply {
  readonly status: number;
  readonly body: string;
}

interface Developer {
  readonly file: KeyFile;
  readonly project: Id;
  readonly wall: Id;
  readonly place: string;
  readonly secret: string;
}

/** A developer's key made here, as the front shows it: the secret's text and the place the front answers for it. */
async function developer(): Promise<Developer> {
  const file = await KeyFile.made();
  const [project, wall] = [issueId(), issueId()];
  const bytes = Uint8Array.from([...file.key.exportSecret(), ...idBytes(project), ...idBytes(file.origin), ...idBytes(file.id)]);
  const secret = `${SECRET_PREFIX}${toBase64(bytes).split("+").join("-").split("/").join("_").split("=").join("")}`;
  const place = JSON.stringify({ key: file.id, name: keyNameOf("sandbox", file.id), environment: "sandbox", origin: file.origin, project: { wall: project, agent: issueId() }, environment_wall: { wall, agent: issueId() } });
  return { file, project, wall, place, secret };
}

/** A front that is a script: it answers where the key signs, and what `answer` says to every other call. */
async function scripted<T>(dev: Developer, answer: (seen: Seen) => Reply, attempt: (url: string, calls: readonly Seen[]) => Promise<T>): Promise<T> {
  const calls: Seen[] = [];
  const server: Server = createServer((request: IncomingMessage, reply) => {
    const parts: Buffer[] = [];
    request.on("data", (part: Buffer) => parts.push(part));
    request.on("end", () => {
      const seen: Seen = { method: request.method === undefined ? "" : request.method, path: request.url === undefined ? "" : request.url, body: Buffer.concat(parts).toString("utf8") };
      calls.push(seen);
      const given = seen.method === "GET" && seen.path === `/v1/keys/${dev.file.id}/place` ? { status: 200, body: dev.place } : answer(seen);
      reply.writeHead(given.status, { "content-type": "application/json" });
      reply.end(given.body);
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  if (address === null || typeof address !== "object") {
    throw new Error("the script listens on no port");
  }
  try {
    return await attempt(`http://127.0.0.1:${address.port}`, calls);
  } finally {
    await new Promise<void>((done) => server.close(() => done()));
  }
}

/** Whether `proof` is a signature of `file`'s key over a claim on `organization` that asks `hash`, under `action` when one is named. */
function proves(file: KeyFile, organization: Id, proof: Fields, hash: Uint8Array, action: Id | null): boolean {
  const claim: Claim = { organization, id: parseId(proof.text("id")), origin: parseId(proof.text("origin")), agent: parseId(proof.text("agent")), action: parseId(proof.text("action")), payload: hash, custom: { case: "absent" } };
  const key = createPublicKey({ key: Buffer.concat([SPKI_PREFIX, file.key.publicBytes]), format: "der", type: "spki" });
  return (action === null || claim.action === action) && verify(null, message(claim, parseId(proof.text("key"))), key, fromBase64(proof.text("signature")));
}

function callAt(calls: readonly Seen[], index: number): Seen {
  const found = calls[index];
  if (found === undefined) {
    throw new Error(`call ${index + 1} was not made`);
  }
  return found;
}

function fieldsOf(text: string): Fields {
  return new Fields("a sent body", parseJson(text));
}

/** The id the path of a unit's read names: its sixth segment. */
function unitOf(path: string): Id {
  const segment = path.split("/")[5];
  if (segment === undefined) {
    throw new Error(`no unit in the path ${path}`);
  }
  return parseId(segment);
}

test("a transfer is one signed command posted to the acts route, naming the measure the project's names give the currency", async () => {
  const dev = await developer();
  const [source, alice] = [issueId(), issueId()];
  const answer = (): Reply => ({ status: 200, body: JSON.stringify({ outcome: "applied", transaction: issueId(), time: 1700000000000000, units: [] }) });
  await scripted(dev, answer, async (url, calls) => {
    const applied = await ledger({ url, secretKey: dev.secret }).transfer([{ currency: "KRW", amount: 1000, from: source, to: alice }]);
    assert.equal(applied.time, 1700000000000000n);
    assert.deepEqual(
      calls.map((each) => `${each.method} ${each.path}`),
      [`GET /v1/keys/${dev.file.id}/place`, `POST /v1/walls/${dev.wall}/acts`],
    );
    const command = Buffer.from(fromBase64(fieldsOf(callAt(calls, 1).body).text("command")));
    for (const wanted of [measureOf(dev.project, "KRW"), source, alice]) {
      assert.ok(command.includes(Buffer.from(idBytes(wanted))), `the command names ${wanted}`);
    }
    assert.ok(command.includes(Buffer.from("moves value in 1 move")), "the command states its reason");
  });
});

test("the engine's refusal of a move is a refusal with its code", async () => {
  const dev = await developer();
  const answer = (): Reply => ({ status: 409, body: JSON.stringify({ outcome: "refused", code: "JG312", transaction: issueId(), time: 5 }) });
  await scripted(dev, answer, async (url) => {
    await assert.rejects(
      ledger({ url, secretKey: dev.secret }).transfer([{ currency: "KRW", amount: 5, from: issueId(), to: issueId() }], { reason: "pays" }),
      (failure: Error) => failure instanceof SregRefusal && failure.code === "JG312" && failure.status === 409,
    );
  });
});

test("a unit's holdings are read by the key's proof over the unit and no names, exactly, and a balance is asked by currency", async () => {
  const dev = await developer();
  const [alice, never] = [issueId(), issueId()];
  const held = [
    { measure: measureOf(dev.project, "KRW"), balance: "4611686018427387905" },
    { measure: measureOf(dev.project, "USD"), balance: "-7" },
  ];
  const answer = (seen: Seen): Reply => {
    const sent = fieldsOf(seen.body);
    const unit = unitOf(seen.path);
    assert.ok(proves(dev.file, dev.wall, sent.object("proof"), lookedHash(unit, []), null), "the read is the key's proof over the unit and its names");
    assert.deepEqual(sent.texts("names"), []);
    const rows = unit === alice ? held.map((each) => `{"measure":"${each.measure}","balance":${each.balance},"transaction":"${issueId()}"}`) : [];
    return { status: 200, body: `{"unit":"${unit}","kind":"Account","kind_version":1,"facts":[],"versions":[],"holdings":[${rows.join(",")}]}` };
  };
  await scripted(dev, answer, async (url, calls) => {
    const money = ledger({ url, secretKey: dev.secret });
    assert.deepEqual((await money.holdings(alice)).map((each) => each.balance), [2n ** 62n + 1n, -7n]);
    assert.equal(await money.balance(alice, "KRW"), 2n ** 62n + 1n);
    assert.equal(await money.balance(alice, "USD"), -7n);
    assert.equal(await money.balance(alice, "EUR"), null);
    assert.equal(await money.balance(never, "KRW"), null);
    assert.equal(calls.filter((each) => each.path.endsWith("/place")).length, 1, "the place is read once");
  });
});
