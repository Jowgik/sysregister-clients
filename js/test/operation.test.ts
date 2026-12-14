// A call of an operation kind by its name (ADR 0004; founder, 2026-12-01: "yes. transfer is an act, no?"). Two kinds of check. The bytes of a
// call command are held equal, byte for byte, to what the engine writes for the same call (crates/front/tests/bytes_call.rs writes the file this
// reads), so the SDK states the call as the engine reads it. The client's behaviour is held against a front that is a script: the call is one
// signed command (never a body, which cannot carry the request key a value ask needs, JG414), it carries the version the wall holds in force, a
// call with no amount is refused before anything is sent, and the engine's refusal of the act, with its code, is the call's refusal. That the
// engine applies such an act whole, and refuses an unbalanced one writing nothing, is crates/front/tests/call_transfer over real HTTP.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer, IncomingMessage, Server } from "node:http";
import { join } from "node:path";
import { test } from "node:test";
import {
  amount,
  callContent,
  callOf,
  compileDefinitions,
  decimal,
  Fields,
  FactValueMismatch,
  fromBase64,
  hash as commandHash,
  Id,
  idBytes,
  issueId,
  sreg,
  SregRefusal,
  KeyFile,
  keyNameOf,
  Operation,
  OperationArgumentMissing,
  OperationArgumentUnknown,
  OperationNotDefined,
  OperationNotHeld,
  OriginKey,
  parseId,
  parseJson,
  SECRET_PREFIX,
  Signer,
  signCommandUnder,
  toBase64,
  utf8,
} from "../src/index.js";
import { need } from "./env.js";

const STATUS = `{"name":"status","sensitive":false,"required":true,"limits":{"type":"text","shortest":1,"longest":40,"format":["letter"],"choices":"any"}}`;

/** A sale kind, an account kind that holds won, and the operation that starts a sale and moves its price from the payer to the till. */
const SHOP = `{"kinds":[
  {"name":"Sale","atom":"entity","access":"open","state":"status","first":"open","steps":[],"facts":[${STATUS}]},
  {"name":"Account","atom":"entity","access":"open","state":"status","first":"open","steps":[],"facts":[${STATUS}],"value":{"owe":true,"hold":true,"measures":["KRW"]}},
  {"name":"PaySale","atom":"operation","access":"open","state":"status","first":"open","steps":[],"facts":[${STATUS}],"operation":{"name":"PaySale","grant":"start",
    "parameters":[{"name":"label","type":"text"},{"name":"price","type":"amount"},{"name":"ratio","type":"decimal"},{"name":"payer","type":{"unit":"Account"}},{"name":"till","type":{"unit":"Account"}}],
    "steps":[{"start":{"unit":"sale","kind":"Sale","facts":[{"fact":"title","parameter":"label"}]}},{"transfer":{"from":"payer","to":"till","currency":"KRW","amount":"price"}}],
    "attributes":[{"name":"title","sensitive":false}]}}]}`;

function written(name: string): Fields {
  return new Fields(name, parseJson(readFileSync(join(need("JOWGIK_BYTES_DIR"), name), "utf8")));
}

test("a call command is the bytes the engine writes for the same call, key and ids, and its hash is the engine's", () => {
  const engine = written("call_command.json");
  const key = OriginKey.fromSecret(fromBase64(engine.text("secret")));
  const place = { organization: parseId(engine.text("wall")), origin: parseId(engine.text("origin")), keyId: parseId(engine.text("key")), agent: parseId(engine.text("agent")), action: parseId(engine.text("action")) };
  const operation = compileDefinitions(issueId(), SHOP).operations[0];
  assert.ok(operation !== undefined);
  const call = callOf(operation, engine.number("version"), {
    label: engine.text("label"),
    price: amount(engine.number("price")),
    ratio: decimal("12.50"),
    payer: parseId(engine.text("payer")),
    till: parseId(engine.text("till")),
  });
  assert.equal(call.grant, engine.number("grant"));
  const content = { ...callContent(engine.text("reason"), call), transaction: parseId(engine.text("transaction")) };
  assert.deepEqual(Buffer.from(commandHash(content)), Buffer.from(fromBase64(engine.text("hash"))), "the hash the claim signs is the engine's");
  const made = signCommandUnder(new Signer(key, place), content, parseId(engine.text("claim")));
  const wanted = fromBase64(engine.text("command"));
  const at = made.bytes.findIndex((byte, index) => byte !== wanted[index]);
  assert.ok(made.bytes.length === wanted.length && at === -1, `the SDK wrote ${made.bytes.length} bytes, the engine ${wanted.length}; first difference at byte ${at}`);
  assert.equal(made.operation, Operation.Start);
});

test("the definitions name each operation kind with its grant and parameters, in the file's order", () => {
  const defined = compileDefinitions(issueId(), SHOP);
  assert.deepEqual(
    defined.operations.map((each) => [each.name, each.grant, each.parameters.map((parameter) => parameter.name)]),
    [["PaySale", "start", ["label", "price", "ratio", "payer", "till"]]],
  );
});

interface Seen {
  readonly method: string;
  readonly path: string;
  readonly body: string;
}

interface Developer {
  readonly file: KeyFile;
  readonly text: string;
  readonly place: string;
  readonly wall: Id;
}

interface Answer {
  readonly status: number;
  readonly body: string;
}

async function developer(): Promise<Developer> {
  const file = await KeyFile.made();
  const [project, wall] = [issueId(), issueId()];
  const bytes = Uint8Array.from([...file.key.exportSecret(), ...idBytes(project), ...idBytes(file.origin), ...idBytes(file.id)]);
  const text = `${SECRET_PREFIX}${toBase64(bytes).split("+").join("-").split("/").join("_").split("=").join("")}`;
  const place = JSON.stringify({ key: file.id, name: keyNameOf("sandbox", file.id), environment: "sandbox", origin: file.origin, project: { wall: project, agent: issueId() }, environment_wall: { wall, agent: issueId() } });
  return { file, text, place, wall };
}

function kindsAnswer(dev: Developer, held: readonly { readonly name: string; readonly className: string; readonly version: number }[]): string {
  const kinds = held.map((each) => ({ class: 3, class_name: each.className, name: each.name, version: each.version, transaction: issueId(), carried: "declared", facts: [] }));
  return JSON.stringify({ wall: dev.wall, kinds });
}

/** A front that is a script: it answers the place read, and to each other call what `answer` says; it returns what `attempt` returns and every call seen. */
async function scripted<T>(dev: Developer, answer: (seen: Seen) => Answer, attempt: (url: string) => Promise<T>): Promise<{ readonly result: T; readonly calls: readonly Seen[] }> {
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
    return { result: await attempt(`http://127.0.0.1:${address.port}`), calls };
  } finally {
    await new Promise<void>((done) => server.close(() => done()));
  }
}

function callAt(calls: readonly Seen[], index: number): Seen {
  const found = calls[index];
  if (found === undefined) {
    throw new Error(`call ${index + 1} was not made`);
  }
  return found;
}

function posts(calls: readonly Seen[]): number {
  return calls.filter((each) => each.method === "POST").length;
}

const HELD = [{ name: "PaySale", className: "operation", version: 3 }];

function applied(seen: Seen, dev: Developer): Answer {
  if (seen.method === "GET" && seen.path === `/v1/walls/${dev.wall}/kinds`) {
    return { status: 200, body: kindsAnswer(dev, HELD) };
  }
  return { status: 200, body: JSON.stringify({ outcome: "applied", transaction: issueId(), time: 1 }) };
}

test("a call is one signed command to the acts route, at the version the wall holds, with the payment inside it and no body", async () => {
  const dev = await developer();
  const [payer, till] = [issueId(), issueId()];
  const { calls } = await scripted(
    dev,
    (seen) => applied(seen, dev),
    (url) => sreg({ url, secretKey: dev.text, definitions: SHOP }).call("PaySale", { label: "open", price: amount(25000), ratio: decimal("1.5"), payer, till }),
  );
  assert.deepEqual(
    calls.map((each) => `${each.method} ${each.path}`),
    [`GET /v1/keys/${dev.file.id}/place`, `GET /v1/walls/${dev.wall}/kinds`, `POST /v1/walls/${dev.wall}/acts`],
  );
  const posted = new Fields("the act", parseJson(callAt(calls, 2).body));
  assert.deepEqual(posted.names(), ["command"], "a signed command, never a body");
  const bytes = Buffer.from(fromBase64(posted.text("command")));
  for (const held of [Buffer.from(utf8("PaySale")), Buffer.from(idBytes(payer)), Buffer.from(idBytes(till)), Buffer.from(utf8("open"))]) {
    assert.ok(bytes.includes(held), "the call names the kind, its argument and the units handed in");
  }
});

test("a call with no amount is refused before any act is sent, and so is a name the kind has no parameter of, a kind the definitions lack and a kind the wall lacks", async () => {
  const dev = await developer();
  const [payer, till] = [issueId(), issueId()];
  const refused = (url: string, name: string, given: Parameters<ReturnType<typeof sreg>["call"]>[1]): Promise<Error> =>
    sreg({ url, secretKey: dev.text, definitions: SHOP })
      .call(name, given)
      .then(
        () => new Error("the call was applied where a refusal was wanted"),
        (raised: Error) => raised,
      );
  const { result, calls } = await scripted(
    dev,
    (seen) => applied(seen, dev),
    async (url) => [
      await refused(url, "PaySale", { label: "open", ratio: decimal("1.5"), payer, till }),
      await refused(url, "PaySale", { label: "open", price: amount(1), ratio: decimal("1.5"), payer, till, extra: "x" }),
      await refused(url, "Missing", {}),
      await refused(url, "PaySale", { label: "open", price: "25000", ratio: decimal("1.5"), payer, till }),
    ],
  );
  const [missing, unknown, undefinedKind, wrongType] = result;
  assert.ok(missing instanceof OperationArgumentMissing && missing.parameter === "price");
  assert.ok(unknown instanceof OperationArgumentUnknown);
  assert.ok(undefinedKind instanceof OperationNotDefined);
  assert.ok(wrongType instanceof FactValueMismatch);
  assert.equal(posts(calls), 0, "no act was sent for a call that was refused here");
  const absent = await scripted(
    dev,
    (seen) => (seen.path.endsWith("/kinds") ? { status: 200, body: kindsAnswer(dev, []) } : applied(seen, dev)),
    (url) => refused(url, "PaySale", { label: "open", price: amount(1), ratio: decimal("1.5"), payer, till }),
  );
  assert.ok(absent.result instanceof OperationNotHeld);
  assert.equal(posts(absent.calls), 0);
});

test("the engine's refusal of the act, with its code, is the call's refusal, and the act is sent once", async () => {
  const dev = await developer();
  const [payer, till] = [issueId(), issueId()];
  const transaction = issueId();
  const { result, calls } = await scripted(
    dev,
    (seen) => (seen.method === "POST" ? { status: 409, body: JSON.stringify({ outcome: "refused", code: "JG1212", transaction, time: 7 }) } : applied(seen, dev)),
    (url) =>
      sreg({ url, secretKey: dev.text, definitions: SHOP })
        .call("PaySale", { label: "open", price: amount(25000), ratio: decimal("1.5"), payer, till })
        .then(
          () => new Error("applied"),
          (raised: Error) => raised,
        ),
  );
  assert.ok(result instanceof SregRefusal);
  assert.deepEqual([result.code, result.status, result.came.case], ["JG1212", 409, "refused"]);
  assert.equal(posts(calls), 1, "one act, sent once");
});
