// The developer layer against a front that is a script: the deploy's reconciliation loop, the named writes and reads, the secret key and the
// error body's cause. A scripted front answers what the contract says; each test holds what the SDK sends (its proofs verify under the key,
// its acts carry what the step asked) and what it makes of each alternative of the answer. That the real front accepts these bytes is the
// front-backed deploy test's, which is not run here.

import assert from "node:assert/strict";
import { createPublicKey, verify } from "node:crypto";
import { createServer, IncomingMessage, Server } from "node:http";
import { inspect } from "node:util";
import { test } from "node:test";
import {
  actionOf,
  amount,
  attributeOf,
  bodyHash,
  CARRIED,
  Claim,
  compileDefinitions,
  deployAnswerOf,
  deployHash,
  DeployAnswer,
  FactNamesNeeded,
  FactValueMismatch,
  Fields,
  fromBase64,
  Id,
  idBytes,
  issueId,
  sreg,
  SregRefusal,
  KeyFile,
  keyNameOf,
  KeyIsOfAnotherEnvironment,
  lookedHash,
  message,
  Operation,
  OriginKey,
  parseJson,
  SECRET_KEY_VARIABLE,
  SECRET_PREFIX,
  SecretKey,
  SecretKeyAbsent,
  SecretKeyUnreadable,
  Signer,
  StepAttributeUnknown,
  stepCommand,
  Target,
  toBase64,
  TranslationHashWrong,
  utf8,
  WireError,
  writtenHash,
} from "../src/index.js";

const SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

interface Seen {
  readonly method: string;
  readonly path: string;
  readonly body: string;
}

interface Reply {
  readonly status: number;
  readonly body: string;
}

/** A front that is a script: it records what it is sent, answers the read of where `dev`'s key signs (call 1 of every client) and answers what `answer` says to every other call. */
async function scripted<T>(dev: Developer, answer: (seen: Seen, calls: readonly Seen[]) => Reply, attempt: (url: string, calls: readonly Seen[]) => Promise<T>): Promise<T> {
  const calls: Seen[] = [];
  const server: Server = createServer((request: IncomingMessage, reply) => {
    const parts: Buffer[] = [];
    request.on("data", (part: Buffer) => parts.push(part));
    request.on("end", () => {
      const seen: Seen = { method: request.method === undefined ? "" : request.method, path: request.url === undefined ? "" : request.url, body: Buffer.concat(parts).toString("utf8") };
      calls.push(seen);
      const given = seen.method === "GET" && seen.path === `/v1/keys/${dev.file.id}/place` ? { status: 200, body: dev.place } : answer(seen, calls);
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

/** The call at `index`, which the test knows was made. */
function callAt(calls: readonly Seen[], index: number): Seen {
  const found = calls[index];
  if (found === undefined) {
    throw new Error(`call ${index + 1} was not made`);
  }
  return found;
}

/** The scripted answer to call `index`, which the test knows is made. */
function answerAt(script: readonly string[], index: number): string {
  const found = script[index];
  if (found === undefined) {
    throw new Error(`the script holds no answer to call ${index + 1}`);
  }
  return found;
}

function pathOnly(path: string): string {
  return path.includes("?") ? path.slice(0, path.indexOf("?")) : path;
}

function failed(why: string): never {
  throw new Error(why);
}

interface Developer {
  readonly file: KeyFile;
  readonly project: Id;
  readonly wall: Id;
  readonly text: string;
  /** What the front answers to the read of where the key signs. */
  readonly place: string;
  readonly secret: string;
}

/** A developer's key made here, as the front shows it: the secret's text `SecretKey.parse` reads, and the place the front answers for it on a project wall and an environment wall. */
async function developer(environment: Target): Promise<Developer> {
  const file = await KeyFile.made();
  const [project, wall] = [issueId(), issueId()];
  const bytes = Uint8Array.from([...file.key.exportSecret(), ...idBytes(project), ...idBytes(file.origin), ...idBytes(file.id)]);
  const text = `${SECRET_PREFIX}${toBase64(bytes).split("+").join("-").split("/").join("_").split("=").join("")}`;
  const place = JSON.stringify({
    key: file.id,
    name: keyNameOf(environment, file.id),
    environment,
    origin: file.origin,
    project: { wall: project, agent: issueId() },
    environment_wall: { wall, agent: issueId() },
  });
  return { file, project, wall, text, place, secret: text };
}

/** Whether `proof` is a signature of `file`'s key over a claim on `organization` that asks `hash`, as the front's proof check reads it. */
function proves(file: KeyFile, organization: Id, proof: Fields, hash: Uint8Array): boolean {
  const claim: Claim = { organization, id: proof.text("id") as Id, origin: proof.text("origin") as Id, agent: proof.text("agent") as Id, action: proof.text("action") as Id, payload: hash, custom: { case: "absent" } };
  const key = createPublicKey({ key: Buffer.concat([SPKI_PREFIX, file.key.publicBytes]), format: "der", type: "spki" });
  return verify(null, message(claim, proof.text("key") as Id), key, fromBase64(proof.text("signature")));
}

const BODY = Uint8Array.of(1, 2, 3, 4);
const DECLARING = Uint8Array.of(7, 7, 7);

const DEFINITIONS = `{"kinds":[{"name":"Note","atom":"entity","access":"open","state":"status","first":"draft","steps":[],"facts":[
  {"name":"status","sensitive":false,"required":true,"limits":{"type":"text","shortest":1,"longest":40,"format":["letter"],"choices":{"only":["draft","published"]}}},
  {"name":"price","sensitive":false,"required":false,"limits":{"type":"amount","least":0,"most":100000}}]}]}`;

type StepJson = { readonly [name: string]: string | number | readonly string[] };

function step(act: string, wall: Id, project: Id, more: StepJson): StepJson {
  return { act, wall, project, reason: `${act} for the test`, attributes: [], kind: "", version: 0, class: 0, body: "", declaring: "", ...more };
}

interface Parts {
  readonly applied?: readonly object[];
  readonly refused?: object;
  readonly sealing?: readonly string[];
  readonly next?: readonly StepJson[];
  readonly done: boolean;
}

function answerOf(dev: Developer, target: Target, parts: Parts): string {
  const base = {
    project: dev.project,
    wall: dev.wall,
    environment: target,
    applied: parts.applied === undefined ? [] : parts.applied,
    sealing: parts.sealing === undefined ? [] : parts.sealing,
    next: parts.next === undefined ? [] : parts.next,
    done: parts.done,
  };
  return JSON.stringify(parts.refused === undefined ? base : { ...base, refused: parts.refused });
}

const FACTS = (project: Id): readonly string[] => [attributeOf(project, "status"), attributeOf(project, "price")];

test("a deploy posts the file, signs the steps each answer asks for, and posts again until the wall holds the file: three calls, every proof and act the key's", async () => {
  const dev = await developer("sandbox");
  const { project, wall } = dev;
  const first = [step("declare_facts", project, project, { attributes: FACTS(project) }), step("declare_kind", project, project, { kind: "Note", version: 1, class: 1, body: toBase64(BODY) })];
  const second = [step("declare_facts", wall, project, { attributes: FACTS(project) }), step("move", wall, project, { kind: "Note", version: 1, class: 1, body: toBase64(BODY), declaring: toBase64(DECLARING) })];
  const script = [
    answerOf(dev, "sandbox", { next: first, done: false }),
    answerOf(dev, "sandbox", { applied: [{ wall: project, transaction: issueId() }, { wall: project, transaction: issueId() }], next: second, done: false }),
    answerOf(dev, "sandbox", { applied: [{ wall, transaction: issueId() }, { wall, transaction: issueId() }], done: true }),
  ];
  const outcome = await scripted(
    dev,
    (_seen, calls) => ({ status: 200, body: answerAt(script, calls.length - 2) }),
    async (url, calls) => {
      const db = sreg({ url, secretKey: dev.text });
      const done = await db.deploy(DEFINITIONS, "sandbox");
      assert.equal(calls.length, 4);
      assert.equal(`${callAt(calls, 0).method} ${callAt(calls, 0).path}`, `GET /v1/keys/${dev.file.id}/place`, "the first call reads where the key signs");
      const wallsOfActs = [[], [project, project], [wall, wall]];
      for (const [at, call] of calls.slice(1).entries()) {
        assert.equal(`${call.method} ${call.path}`, `POST /v1/walls/${project}/deploy`);
        const body = new Fields("a deploy call", parseJson(call.body));
        assert.equal(body.text("definitions"), DEFINITIONS);
        assert.equal(body.text("environment"), "sandbox");
        assert.equal(body.text("wall"), wall);
        assert.ok(proves(dev.file, project, body.object("project_proof"), deployHash(project, "sandbox")), "the project's proof signs the deploy of the project");
        assert.ok(proves(dev.file, wall, body.object("wall_proof"), deployHash(wall, "sandbox")), "the wall's proof signs the deploy of the wall");
        assert.deepEqual(
          body.list("acts").map((each) => each.text("wall")),
          wallsOfActs[at],
          `the acts signed so far, each for its step's wall (call ${at + 1})`,
        );
      }
      const acts = (index: number) => new Fields("a deploy call", parseJson(callAt(calls, index).body)).list("acts").map((each) => Buffer.from(fromBase64(each.text("command"))));
      const [facts, kind] = acts(2);
      assert.ok(facts !== undefined && kind !== undefined);
      assert.ok(facts.includes(Buffer.from(idBytes(attributeOf(project, "price")))), "the facts act declares the attribute the file names");
      assert.ok(!facts.includes(Buffer.from(idBytes(CARRIED.act))));
      assert.ok(kind.includes(Buffer.from(idBytes(CARRIED.act))) && kind.includes(Buffer.from("Note")) && kind.includes(Buffer.from(BODY)), "the kind act carries its version");
      assert.ok(!kind.includes(Buffer.from(DECLARING)));
      const [, moved] = acts(3);
      assert.ok(moved !== undefined && moved.includes(Buffer.from(idBytes(CARRIED.declaring))) && moved.includes(Buffer.from(DECLARING)), "the move carries the project's declaring act");
      assert.notEqual(db.definitions(), null, "the client holds the file it deployed, to type values by");
      return done;
    },
  );
  assert.equal(outcome.case, "done");
  assert.equal(outcome.calls, 3);
  assert.equal(outcome.applied.length, 4);
});

test("a move the engine refused is the outcome, with its code, its transaction and every unit that breaks it named", async () => {
  const dev = await developer("sandbox");
  const [one, two] = [issueId(), issueId()];
  const refused = { wall: dev.wall, code: "JG1259", transaction: issueId(), units: [one, two] };
  const outcome = await scripted(
    dev,
    () => ({ status: 409, body: answerOf(dev, "sandbox", { refused, next: [], done: false }) }),
    (url) => sreg({ url, secretKey: dev.text }).deploy(DEFINITIONS, "sandbox"),
  );
  assert.equal(outcome.case, "refused");
  if (outcome.case === "refused") {
    assert.deepEqual({ wall: outcome.refusal.wall, code: outcome.refusal.code, transaction: outcome.refusal.transaction, units: outcome.refusal.units }, refused);
    assert.equal(outcome.calls, 1);
  }
});

test("kinds that wait for the sealer are the outcome when nothing is left to sign, and a deploy that never finishes ends after its calls", async () => {
  const dev = await developer("production");
  const sealing = await scripted(
    dev,
    () => ({ status: 200, body: answerOf(dev, "production", { sealing: ["Note"], done: false }) }),
    (url) => sreg({ url, secretKey: dev.text }).deploy(DEFINITIONS, "production", { intervalMs: 1, timeoutMs: 5 }),
  );
  assert.deepEqual(sealing, { case: "timed_out", kinds: ["Note"], applied: [], calls: 5 });
  const endless = await scripted(
    dev,
    () => ({ status: 200, body: answerOf(dev, "production", { next: [step("declare_facts", dev.project, dev.project, { attributes: FACTS(dev.project) })], done: false }) }),
    (url) => sreg({ url, secretKey: dev.text }).deploy(DEFINITIONS, "production"),
  );
  assert.equal(endless.case, "unfinished");
  assert.equal(endless.calls, 8);
});

test("a deploy to the environment the key is not of is refused before a call, and a step for another wall is never signed", async () => {
  const dev = await developer("sandbox");
  await scripted(
    dev,
    () => ({ status: 200, body: "" }),
    async (url, calls) => {
      await assert.rejects(sreg({ url, secretKey: dev.text }).deploy(DEFINITIONS, "production"), (failure: Error) => failure instanceof KeyIsOfAnotherEnvironment && failure.asked === "production" && failure.held === "sandbox");
      assert.equal(calls.length, 1);
    },
  );
  const foreign = issueId();
  await scripted(
    dev,
    () => ({ status: 200, body: answerOf(dev, "sandbox", { next: [step("declare_facts", foreign, dev.project, { attributes: FACTS(dev.project) })], done: false }) }),
    async (url) => {
      await assert.rejects(sreg({ url, secretKey: dev.text }).deploy(DEFINITIONS, "sandbox"), (failure: Error) => failure.name === "StepWallForeign");
    },
  );
});

test("a step is one of three acts, each read by its own fields, and an answer outside the contract is a wire error naming it", () => {
  const [project, wall] = [issueId(), issueId()];
  const text = (parts: object) => new Fields("an answer", parseJson(JSON.stringify(parts)));
  const base = { project, wall, environment: "sandbox", applied: [], sealing: [], done: false };
  const declareFacts = step("declare_facts", wall, project, { attributes: FACTS(project) });
  const declareKind = step("declare_kind", project, project, { kind: "Note", version: 2, class: 1, body: toBase64(BODY) });
  const move = step("move", wall, project, { kind: "Note", version: 2, class: 1, body: toBase64(BODY), declaring: toBase64(DECLARING) });
  const parsed: DeployAnswer = deployAnswerOf(text({ ...base, next: [declareFacts, declareKind, move] }));
  assert.deepEqual(
    parsed.next.map((each) => each.case),
    ["declare_facts", "declare_kind", "move"],
  );
  assert.deepEqual(parsed.refusal, { case: "none" });
  const [facts, kind, moved] = parsed.next;
  assert.ok(facts !== undefined && facts.case === "declare_facts");
  assert.deepEqual(facts.attributes, FACTS(project));
  assert.ok(kind !== undefined && kind.case === "declare_kind" && kind.version === 2n && kind.class === 1n && Buffer.from(kind.body).equals(Buffer.from(BODY)));
  assert.ok(moved !== undefined && moved.case === "move" && Buffer.from(moved.declaring).equals(Buffer.from(DECLARING)));
  const refused = deployAnswerOf(text({ ...base, next: [], refused: { wall, code: "JG1259", transaction: issueId(), units: [issueId()] } }));
  assert.equal(refused.refusal.case, "refused");
  const wire: Array<readonly [object, string]> = [
    [{ ...base, next: [step("sign_here", wall, project, {})] }, "none of declare_facts, declare_kind or move"],
    [{ ...base, environment: "staging", next: [] }, "neither sandbox nor production"],
    [{ ...base, next: [step("move", wall, project, { declaring: "not base64!" })] }, "base64"],
    [{ project }, "no field wall"],
  ];
  for (const [shape, why] of wire) {
    assert.throws(() => deployAnswerOf(text(shape)), (failure: Error) => failure.message.includes(why) || failure instanceof WireError, why);
  }
  const signer = new Signer(OriginKey.fromSecret(new Uint8Array(32).fill(1)), { organization: wall, origin: issueId(), keyId: issueId(), agent: issueId(), action: issueId() });
  assert.throws(() => stepCommand(facts, signer, compileDefinitions(issueId(), DEFINITIONS)), StepAttributeUnknown);
  assert.doesNotThrow(() => stepCommand(facts, signer, compileDefinitions(project, DEFINITIONS)));
});

test("the secret key is read by one parser, never shown, and a variable that is not set is its own refusal", async () => {
  const dev = await developer("sandbox");
  const key = SecretKey.parse(dev.text);
  assert.deepEqual([key.wall, key.origin, key.id], [dev.project, dev.file.origin, dev.file.id]);
  assert.equal(SecretKey.in({ [SECRET_KEY_VARIABLE]: dev.text }).wall, dev.project);
  assert.throws(() => SecretKey.in({}), SecretKeyAbsent);
  assert.throws(() => SecretKey.in({ [SECRET_KEY_VARIABLE]: "" }), SecretKeyAbsent);
  for (const shown of [JSON.stringify(key), inspect(key), String(key)]) {
    assert.ok(!shown.includes(dev.secret) && !shown.includes(dev.project), shown);
  }
  const broken = [dev.text.replace(SECRET_PREFIX, "jk_key_"), dev.text.slice(0, -1), `${dev.text}A`, "not a key", JSON.stringify({ secret: dev.text })];
  for (const text of broken) {
    assert.throws(
      () => SecretKey.parse(text),
      (failure: Error) => failure instanceof SecretKeyUnreadable && !failure.message.includes(dev.secret),
      text.slice(0, 40),
    );
  }
});

interface Written {
  transaction: Id;
}

/** A front of one environment's wall that translates names, applies acts and lists a unit, as the contract says. */
function writing(dev: Developer, started: Written, unit: Id, operation: Operation): (seen: Seen) => Reply {
  return (seen) => {
    const here = pathOnly(seen.path);
    if (here.endsWith("/acts/named")) {
      const asked = new Fields("a named act", parseJson(seen.body));
      assert.equal(asked.text("project"), dev.project);
      assert.ok(proves(dev.file, dev.wall, asked.object("proof"), writtenHash(dev.wall, asked.text("body"))), "the proof signs the body's exact text");
      const body = JSON.parse(asked.text("body")) as { starts: { version?: number; facts: { name?: string; attribute?: string }[] }[]; changes: { facts: { name?: string; attribute?: string }[] }[] };
      for (const start of body.starts) {
        start.version = 1;
      }
      for (const holder of [...body.starts, ...body.changes]) {
        for (const fact of holder.facts) {
          fact.attribute = attributeOf(dev.project, fact.name === undefined ? failed("a fact without a name") : fact.name);
          delete fact.name;
        }
      }
      const text = JSON.stringify(body);
      return { status: 200, body: JSON.stringify({ body: text, hash: toBase64(bodyHash(text)) }) };
    }
    if (here.endsWith("/acts")) {
      const act = new Fields("an act", parseJson(seen.body));
      assert.equal(toBase64(bodyHash(act.text("body"))), act.text("hash"));
      const proof = act.object("proof");
      assert.equal(proof.text("action"), actionOf(operation), "the claim names the action of the one operation the body calls");
      assert.ok(proves(dev.file, dev.wall, proof, bodyHash(act.text("body"))));
      started.transaction = issueId();
      return { status: 200, body: JSON.stringify({ outcome: "applied", transaction: started.transaction, time: 5 }) };
    }
    if (here.endsWith("/units")) {
      assert.equal(seen.path.slice(seen.path.indexOf("?") + 1), "kind=Note");
      return { status: 200, body: JSON.stringify({ kind: "Note", units: [{ unit, kind: "Note", version: 1, transaction: started.transaction }] }) };
    }
    if (here.endsWith("/named")) {
      const asked = new Fields("a named read", parseJson(seen.body));
      const names = asked.texts("names");
      assert.ok(proves(dev.file, dev.wall, asked.object("proof"), lookedHash(unit, names)), "the proof signs the unit and the names in order");
      const stated = { value_type: 4, value: toBase64(utf8("draft")) };
      return {
        status: 200,
        body: JSON.stringify({
          unit,
          kind: "Note",
          kind_version: 1,
          facts: names.map((name) => (name === "status" ? { name, stated: true, ...stated, transaction: started.transaction } : { name, stated: false, value_type: 0, value: "", transaction: "" })),
          versions: [{ version: 1, transaction: started.transaction, time: 7, facts: names.filter((name) => name === "status").map((name) => ({ name, ...stated, stance: 1, line: 1 })) }],
        }),
      };
    }
    return { status: 404, body: JSON.stringify({ code: "JG1500" }) };
  };
}

test("a start by names is translated by the front, signed over the text it answered, applied, and its unit found by the transaction that made it", async () => {
  const dev = await developer("sandbox");
  const unit = issueId();
  const started = { transaction: issueId() };
  const sent = await scripted(dev, writing(dev, started, unit, Operation.Start), async (url, calls) => {
    const db = sreg({ url, secretKey: dev.text, definitions: DEFINITIONS });
    const made = await db.kind("Note").start({ status: "draft", price: 500 });
    assert.equal(made.unit, unit);
    assert.equal(made.transaction, started.transaction);
    assert.deepEqual(
      calls.map((each) => pathOnly(each.path).replace(dev.wall, "{wall}")),
      [`/v1/keys/${dev.file.id}/place`, "/v1/walls/{wall}/acts/named", "/v1/walls/{wall}/acts", "/v1/walls/{wall}/units"],
    );
    return new Fields("the named act", parseJson(callAt(calls, 1).body)).text("body");
  });
  assert.ok(sent.includes('"starts":[{"kind":"Note","facts":[{"name":"status","value":{"type":"text","value":"draft"},"stance":"assert"},{"name":"price","value":{"type":"amount","value":500},"stance":"assert"}]}]'), sent);
  assert.ok(!sent.includes('"version"'), "the developer states no version of the kind: the front gives the one in force");
  assert.ok(sent.includes('"reason":"starts a Note"'));
});

test("with no definitions a plain number is a number, a typed value is what it says, and a value of another type than the file declares is refused before it is sent", async () => {
  const dev = await developer("sandbox");
  const unit = issueId();
  const text = await scripted(dev, writing(dev, { transaction: issueId() }, unit, Operation.Start), async (url, calls) => {
    await sreg({ url, secretKey: dev.text }).kind("Note").start({ price: 500, label: "x", open: true, raw: Uint8Array.of(1, 2), cost: amount(7n) }, { reason: "a note with every plain type" });
    return new Fields("the named act", parseJson(callAt(calls, 1).body)).text("body");
  });
  for (const part of ['"price","value":{"type":"number","value":500}', '"label","value":{"type":"text","value":"x"}', '"open","value":{"type":"yes_no","value":true}', '"raw","value":{"type":"bytes","value":[1,2]}', '"cost","value":{"type":"amount","value":7}', '"reason":"a note with every plain type"']) {
    assert.ok(text.includes(part), part);
  }
  await scripted(
    dev,
    () => ({ status: 500, body: "" }),
    async (url, calls) => {
      const db = sreg({ url, secretKey: dev.text, definitions: DEFINITIONS });
      await assert.rejects(db.kind("Note").start({ price: "five hundred" }), FactValueMismatch);
      await assert.rejects(db.kind("Note").start({ status: 5 }), FactValueMismatch);
      assert.equal(calls.length, 0, "nothing is sent for a value that is of another type");
    },
  );
});

test("a change states facts of a unit by name and calls the operation State", async () => {
  const dev = await developer("sandbox");
  const unit = issueId();
  const text = await scripted(dev, writing(dev, { transaction: issueId() }, unit, Operation.State), async (url, calls) => {
    const applied = await sreg({ url, secretKey: dev.text, definitions: DEFINITIONS }).kind("Note").change(unit, { status: "published" });
    assert.equal(applied.time, 5n);
    return new Fields("the named act", parseJson(callAt(calls, 1).body)).text("body");
  });
  assert.ok(text.includes(`"changes":[{"target":{"unit":"${unit}"},"facts":[{"name":"status","value":{"type":"text","value":"published"},"stance":"assert"}]}]`), text);
});

test("a list and a get read units by the names asked: each fact stated or unstated, each version, and the kind's own names when the file is held", async () => {
  const dev = await developer("sandbox");
  const unit = issueId();
  const started = { transaction: issueId() };
  await scripted(dev, writing(dev, started, unit, Operation.Start), async (url, calls) => {
    const db = sreg({ url, secretKey: dev.text, definitions: DEFINITIONS });
    const listed = await db.kind("Note").list({ facts: ["status", "price"] });
    assert.equal(listed.length, 1);
    assert.deepEqual(listed[0]?.facts, [
      { case: "stated", name: "status", value: { type: "text", text: "draft" }, transaction: started.transaction },
      { case: "unstated", name: "price" },
    ]);
    assert.deepEqual((await db.kind("Note").list())[0]?.facts, [], "no names asked, no read of a unit's facts");
    const one = await db.kind("Note").get(unit);
    assert.deepEqual(
      one.facts.map((each) => each.name),
      ["status", "price"],
      "the names are the kind's, in the file's order",
    );
    assert.equal(one.kindVersion, 1);
    assert.deepEqual(one.versions[0]?.facts, [{ name: "status", value: { type: "text", text: "draft" }, stance: "assert", line: 1 }]);
    assert.deepEqual((await db.kind("Note").get(unit, ["price"])).facts, [{ case: "unstated", name: "price" }]);
    const bare = sreg({ url, secretKey: dev.text });
    await assert.rejects(bare.kind("Note").get(unit), FactNamesNeeded);
    assert.equal(calls.filter((each) => each.path.endsWith("/named")).length, 3);
  });
});

test("a translation whose text is not the hash it answers is not signed", async () => {
  const dev = await developer("sandbox");
  await scripted(
    dev,
    (seen) => (seen.path.endsWith("/acts/named") ? { status: 200, body: JSON.stringify({ body: "{}", hash: toBase64(new Uint8Array(32)) }) } : { status: 500, body: "" }),
    async (url, calls) => {
      await assert.rejects(sreg({ url, secretKey: dev.text }).kind("Note").start({ status: "draft" }), TranslationHashWrong);
      assert.equal(calls.length, 2, "no act is posted");
    },
  );
});

async function refusedBy(dev: Developer, status: number, body: object): Promise<Error> {
  return scripted(
    dev,
    () => ({ status, body: JSON.stringify(body) }),
    (url) => sreg({ url, secretKey: dev.text }).deploy(DEFINITIONS, "sandbox").then(() => failed("the front answered where a refusal was wanted"), (raised: Error) => raised),
  );
}

test("a refusal shows its cause beside its code: a writer that stopped on a founding the engine could not prove, rows that were unreadable, and the line of a definitions refusal", async () => {
  const dev = await developer("sandbox");
  const refused = await refusedBy(dev, 500, { code: "JG661", says: "the engine stopped", next: "ask again", cause: { kind: "writer_stopped", code: "JG100", cause: { kind: "unproven", code: "JG411" } } });
  assert.ok(refused instanceof SregRefusal);
  assert.deepEqual([refused.code, refused.status, refused.came.case], ["JG661", 500, "front"]);
  assert.deepEqual(refused.cause, { case: "writer_stopped", code: "JG100", cause: { case: "unproven", code: "JG411" } });
  assert.deepEqual(refused.place, { case: "none" });
  const founding = await refusedBy(dev, 500, { code: "JG661", cause: { kind: "refused", code: "JG200" } });
  assert.ok(founding instanceof SregRefusal);
  assert.deepEqual(founding.cause, { case: "refused", code: "JG200" });
  const stopped = await refusedBy(dev, 500, { code: "JG661", cause: { kind: "writer_stopped", code: "JG100" } });
  assert.ok(stopped instanceof SregRefusal);
  assert.deepEqual(stopped.cause, { case: "writer_stopped", code: "JG100", cause: { case: "none" } });
  const rows = await refusedBy(dev, 500, { code: "JG700", cause: { kind: "rows_unreadable", rows: [{ code: "JG11" }, { code: "JG12" }] } });
  assert.ok(rows instanceof SregRefusal);
  assert.deepEqual(rows.cause, { case: "rows_unreadable", codes: ["JG11", "JG12"] });
  const inFile = await refusedBy(dev, 400, { code: "JG1548", says: "two kinds name one fact", next: "use one limit", line: 9, field: "kinds.Task.facts.price" });
  assert.ok(inFile instanceof SregRefusal);
  assert.deepEqual(inFile.place, { case: "at", line: 9, field: "kinds.Task.facts.price" });
  assert.deepEqual(inFile.cause, { case: "none" });
  const odd = await refusedBy(dev, 500, { code: "JG661", cause: { kind: "shrugged" } });
  assert.ok(odd instanceof WireError && odd.message.includes("none the front names"), String(odd));
});
