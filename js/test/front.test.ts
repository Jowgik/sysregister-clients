// The SDK against a real front (ADR 0005 section 8): the signature checked by the front accepting it, and a forged one refused with
// its exact code. Every command is built and signed by the SDK's own code, and the front's acceptance is the proof that the bytes
// and the hashes are the engine's. Each test founds its own wall, so no test reads another's.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import {
  ActBody,
  Asked,
  CONTRACT_VERSION,
  closed,
  Contract,
  emptyContent,
  FactoredActBody,
  factorHash,
  Fields,
  CreationBody,
  Front,
  IssueBody,
  idAt,
  issueId,
  BodyOperationNotOne,
  emptyBody,
  Json,
  KIND,
  SregRefusal,
  SregTransportError,
  MemberBody,
  ORGANIZATION,
  OriginKey,
  parseJson,
  PROOF_HEADER,
  ProductBody,
  proofBody,
  ProofBody,
  ReadBody,
  readHash,
  readNamedHash,
  readNumberedHash,
  requestHash,
  routes,
  signCommand,
  signCommandUnder,
  Signer,
  StartBody,
  kindDeclaringOf,
  kindUnitsOf,
  nodeMembersOf,
  organizationKindsOf,
  signedHeadOf,
  toBase64,
  unitVersionsOf,
  utf8,
  value,
  Organization,
  WireError,
} from "../src/index.js";
import { AGENT, cli, foundWall, front, need, newKeyFile, readKeyFile, signedFounding, STATE, widestText, writeKeyFile } from "./support.js";

/** The refusal `attempt` raises, or a failure naming that it raised none. */
async function refusedBy(attempt: Promise<unknown>): Promise<SregRefusal> {
  try {
    await attempt;
  } catch (failure) {
    if (failure instanceof SregRefusal) {
      return failure;
    }
    throw failure;
  }
  throw new Error("the front answered where a refusal was wanted");
}

function wanted(refusal: SregRefusal, code: string, status: number, came: SregRefusal["came"]["case"]): void {
  assert.equal(`${refusal.code} ${refusal.status} ${refusal.came.case}`, `${code} ${status} ${came}`, refusal.message);
}

/** The dotted names of every field of a JSON value, a field that is itself an object by the names of its own fields. */
function paths(json: Json | object, prefix: string): string[] {
  if (json === null || typeof json !== "object" || Array.isArray(json)) {
    return [prefix];
  }
  return Object.entries(json).flatMap(([name, inner]) => paths(inner, prefix === "" ? name : `${prefix}.${name}`));
}

function objectOf(json: Json): { [name: string]: Json } {
  if (json === null || typeof json !== "object" || Array.isArray(json)) {
    throw new Error(`not an object: ${JSON.stringify(json)}`);
  }
  return json;
}

/** The names of the fields a contract's schema shows: a field is an object with a `type`; an object or optional one holds `fields`, a list `of.fields`. */
function schemaPaths(fields: Json, prefix: string): string[] {
  if (Array.isArray(fields)) {
    // A body that takes more than one form shows each form: the names of all of them, each once.
    return [...new Set(fields.flatMap((form) => schemaPaths(form, prefix)))];
  }
  return Object.entries(objectOf(fields)).flatMap(([name, schema]) => {
    if (name === "one_of") {
      return schemaPaths(schema, prefix);
    }
    const here = prefix === "" ? name : `${prefix}.${name}`;
    const shown = objectOf(schema);
    if (shown["fields"] !== undefined) {
      return schemaPaths(shown["fields"], here);
    }
    if (shown["of"] !== undefined) {
      const element = objectOf(shown["of"])["fields"];
      if (element === undefined) {
        throw new Error(`a list of ${here} names no fields`);
      }
      return schemaPaths(element, here);
    }
    return [here];
  });
}

const sorted =(list: readonly string[]): string[] => [...list].sort();

/** A key's name is its environment's prefix and 24 base32 letters (RFC 4648 section 7, lower case). */
function keyNamed(name: string, prefix: string): boolean {
  const letters = name.slice(prefix.length);
  return name.startsWith(prefix) && letters.length === 24 && [...letters].every((letter) => "0123456789abcdefghijklmnopqrstuv".includes(letter));
}

/** The port a listening server holds. */
function portOf(server: ReturnType<typeof createServer>): number {
  const address = server.address();
  if (address === null || typeof address !== "object") {
    throw new Error("the server listens on no port");
  }
  return address.port;
}

test("the types follow the contract: the front's version, routes, bodies, header and query are the SDK's", async () => {
  const contract: Contract = await front().contract();
  assert.equal(contract.version, CONTRACT_VERSION);
  const held = contract.routes.map((each) => new Fields("a route of the contract", each));
  assert.deepEqual(
    held.map((each) => `${each.text("method")} ${each.text("path")}`),
    Object.values(routes).map((each) => `${each.method} ${each.path}`),
    "the routes, in the front's order",
  );
  // The shape of each body, from the SDK's own typed declaration of it, against the front's declaration it parses by.
  const proof: ProofBody = { id: "id", origin: "id", agent: "id", action: "id", key: "id", signature: "base64" };
  const key = { origin: "id", id: "id", agent: "id", public: "base64" };
  const wall = { wall: "id", command: "base64", key };
  const foundation: IssueBody = { environment: "sandbox" };
  const founding: CreationBody = { command: "base64", key };
  const act: ActBody = { command: "base64" };
  const factored: FactoredActBody = { ...act, second_factor: { at: 0, proof } };
  const read: ReadBody = { unit: "id", proof };
  const start: StartBody = { account: "text", organization: "text" };
  const product: ProductBody = { developer: "id", organization: "id", name: "text", project: wall, live: wall, sandbox: wall };
  const member: MemberBody = { developer: "id", sandbox: wall };
  const bodies = new Map<string, object>([
    ["/v1/walls", { ...foundation }],
    ["/v1/walls/{wall}/founding", { ...founding }],
    ["/v1/walls/{wall}/acts", { ...factored, body: "text", hash: "base64", proof }],
    ["/v1/walls/{wall}/reads", { ...read }],
    ["/v1/platform/developer", { ...start }],
    ["/v1/platform/products", { ...product }],
    ["/v1/platform/products/{product}/members", { ...member }],
  ]);
  for (const each of held) {
    const method = each.text("method");
    const path = each.text("path");
    const declared = bodies.get(path);
    if (method === "POST") {
      assert.notEqual(declared, undefined, `the SDK declares the body of ${method} ${path}`);
      assert.deepEqual(sorted(schemaPaths(each.object("body").toJson(), "")), sorted(paths(declared === undefined ? null : declared, "")), `the body of ${method} ${path}`);
    } else {
      assert.equal(each.has("body"), false, `${method} ${path} takes no body`);
    }
    if (each.has("header")) {
      assert.deepEqual(each.object("header").names(), [PROOF_HEADER], `the header of ${method} ${path}`);
    }
    if (each.has("query")) {
      assert.deepEqual(each.object("query").names(), [path === "/v1/walls/{wall}/units" ? KIND : ORGANIZATION], `the query of ${method} ${path}`);
    }
  }
  assert.deepEqual(sorted(schemaPaths(contract.proof, "")), sorted(Object.keys(proof)), "the proof a read carries");
});

test("a wall is issued, founded with a key made here and named by its environment", async () => {
  const sandbox = await foundWall(front(), "sandbox", "founded-sandbox");
  assert.ok(keyNamed(sandbox.keyName, "sreg_key_test_"), sandbox.keyName);
  const live = await foundWall(front(), "live", "founded-live");
  assert.ok(keyNamed(live.keyName, "sreg_key_live_"), live.keyName);
});

test("one call one act: declare, start, read with its facts, and the outcome names the transaction that made it", async () => {
  const { wall } = await foundWall(front(), "sandbox", "path");
  const note = issueId();
  const declared = await wall.declareFact({ declaration: widestText(note), reason: "declares a note" });
  const started = await wall.start({ kind: AGENT, state: "active", reason: "starts an agent" });
  const held = await wall.read(started.unit);
  assert.deepEqual(
    held.facts.map((each) => ({ attribute: each.attribute, value: each.value, stance: each.stance, transaction: each.transaction })),
    [{ attribute: STATE, value: value.text("active"), stance: "assert", transaction: started.transaction }],
  );
  const outcome = await wall.outcome(started.transaction);
  assert.equal(outcome.outcome, "applied");
  assert.equal(outcome.code, null);
  assert.equal(outcome.reason, "starts an agent");
  assert.equal(outcome.transaction, started.transaction);
  assert.equal((await wall.outcome(declared.transaction)).reason, "declares a note");
  const current = await wall.current(started.unit, STATE);
  assert.deepEqual(current === null ? null : current.value, value.text("active"));
  const replay = await wall.replay();
  assert.deepEqual(replay.findings, [], "every stored act runs again to what is stored");
  assert.ok(replay.acts >= 3, `${replay.acts} acts replayed`);
});

test("a start that states a fact its kind does not describe is refused and recorded, and nothing of it is read", async () => {
  const { wall } = await foundWall(front(), "sandbox", "described");
  const note = issueId();
  await wall.declareFact({ declaration: widestText(note), reason: "declares a note" });
  const refusal = await refusedBy(wall.start({ kind: AGENT, state: "active", facts: [{ attribute: note, value: value.text("a note"), stance: "assert" }], reason: "an agent stating a note" }));
  wanted(refusal, "JG1205", 409, "refused");
  if (refusal.came.case !== "refused") {
    throw new Error("the refusal is not the engine's recorded one");
  }
  const outcome = await wall.outcome(refusal.came.transaction);
  assert.equal(outcome.outcome, "refused");
  assert.equal(outcome.code, "JG1205");
});

test("a fact stated of a unit whose kind does not describe it, and a transfer between units that hold no value, are refused by the engine", async () => {
  const { wall } = await foundWall(front(), "sandbox", "refusals");
  const note = issueId();
  await wall.declareFact({ declaration: widestText(note), reason: "declares a note" });
  const one = await wall.start({ kind: AGENT, state: "active", reason: "starts the first agent" });
  const two = await wall.start({ kind: AGENT, state: "active", reason: "starts the second agent" });
  wanted(await refusedBy(wall.state({ unit: one.unit, attribute: note, value: value.text("hello"), stance: "assert", reason: "states a note" })), "JG1205", 409, "refused");
  const measure = await wall.declareMeasure({ reason: "declares a measure" });
  const transfer = await refusedBy(wall.transfer({ measure: measure.measure, from: one.unit, to: two.unit, amount: 5n, reason: "moves 5" }));
  assert.equal(transfer.status, 409);
  assert.equal(transfer.came.case, "refused");
});

test("a signature made by another secret under the wall's key id is refused JG411, unproven, and the wall's own key is applied", async () => {
  const f = front();
  const { wall, path } = await foundWall(f, "sandbox", "forged");
  const file = readKeyFile(path);
  const place = file.placeOn(wall.id);
  const content = (reason: string) => ({
    ...emptyContent(reason),
    starts: [{ unit: issueId(), sides: closed, kind: { name: AGENT.name, version: AGENT.version }, stateAttribute: STATE, facts: [{ attribute: STATE, value: value.text("active"), stance: "assert" as const }] }],
  });
  const own = await f.act(wall.id, signCommand(new Signer(file.key, place), content("a start by the wall's key")));
  assert.equal(own.transaction.length, 36);
  const forged = new Signer(await OriginKey.generate(), place);
  wanted(await refusedBy(f.act(wall.id, signCommand(forged, content("a forged start")))), "JG411", 403, "unproven");
  wanted(await refusedBy(f.readFacts(forged, issueId())), "JG411", 403, "front");
});

test("a claim for another wall is refused JG416 by the front, and an act on a wall the front does not hold JG1505", async () => {
  const f = front();
  const first = await foundWall(f, "sandbox", "first");
  const second = await foundWall(f, "sandbox", "second");
  const file = readKeyFile(second.path);
  const signer = new Signer(file.key, file.placeOn(second.wall.id));
  const command = signCommand(signer, { ...emptyContent("a measure of wall B"), declarations: [{ case: "measure", measure: issueId() }] });
  wanted(await refusedBy(f.act(first.wall.id, command)), "JG416", 403, "front");
  assert.equal((await f.act(second.wall.id, command)).transaction.length, 36, "the same claim posted to its own wall is applied");
  wanted(await refusedBy(f.act(issueId(), command)), "JG1505", 404, "front");
});

test("a claim made more than sixty seconds before the front's time is refused JG1507", async () => {
  const f = front();
  const { wall, path } = await foundWall(f, "sandbox", "old");
  const file = readKeyFile(path);
  const signer = new Signer(file.key, file.placeOn(wall.id));
  const old = idAt(BigInt(Date.now() - 120_000), new Uint8Array(10).fill(7));
  const command = signCommandUnder(signer, { ...emptyContent("an old claim"), declarations: [{ case: "measure", measure: issueId() }] }, old);
  wanted(await refusedBy(f.act(wall.id, command)), "JG1507", 403, "front");
});

test("a key is begun by the first, the first is ended by the second, and the ended key is refused JG409", async () => {
  const f = front();
  const { wall, path } = await foundWall(f, "sandbox", "keys");
  const first = readKeyFile(path);
  const second = await newKeyFile("second");
  await wall.beginKey({ added: second.file, reason: "begins a second key" });
  writeKeyFile(second.file, second.path, "again");
  const successor = Organization.of(f, readKeyFile(second.path), wall.id);
  await successor.endKey({ ended: first.id, reason: "ends the first key" });
  await successor.declareMeasure({ reason: "an act of the successor" });
  wanted(await refusedBy(wall.declareMeasure({ reason: "an act of the retired key" })), "JG409", 403, "unproven");
});

test("a sandbox key reads nothing of a live wall: refused JG405", async () => {
  const f = front();
  const live = await foundWall(f, "live", "live");
  const sandbox = await foundWall(f, "sandbox", "sandbox");
  const unit = (await live.wall.start({ kind: AGENT, state: "active", reason: "starts an agent" })).unit;
  assert.equal((await live.wall.read(unit)).facts.length, 1);
  const file = readKeyFile(sandbox.path);
  const own = file.placeOn(sandbox.wall.id);
  const asLive = new Signer(file.key, { ...own, organization: live.wall.id });
  wanted(await refusedBy(f.readFacts(asLive, unit)), "JG405", 403, "front");
});

test("the request limit is a refusal with its code: a burst of three times a sandbox key's 25 a second meets JG1508 and 429", async () => {
  const f = front();
  const { wall, path } = await foundWall(f, "sandbox", "limit");
  const unit = (await wall.start({ kind: AGENT, state: "active", reason: "starts an agent" })).unit;
  const file = readKeyFile(path);
  const signer = new Signer(file.key, file.placeOn(wall.id));
  const settled = await Promise.allSettled(Array.from({ length: 75 }, () => f.readFacts(signer, unit)));
  const refusals = settled.flatMap((each) => (each.status === "rejected" && each.reason instanceof SregRefusal ? [each.reason] : []));
  const failed = settled.filter((each) => each.status === "rejected").length;
  assert.equal(failed, refusals.length, "no failure but a refusal");
  assert.ok(refusals.length > 0, "a request over the limit was refused");
  for (const refusal of refusals) {
    wanted(refusal, "JG1508", 429, "front");
  }
  const answered = settled.length - refusals.length;
  assert.ok(answered >= 24 && answered <= 50, `${answered} answered`);
});

test("the read routes answer a developer's own key: the kinds, the units of a kind, a unit's versions, refused for a name no kind has", async () => {
  const f = front();
  const { wall, path } = await foundWall(f, "sandbox", "reads");
  const file = readKeyFile(path);
  const signer = new Signer(file.key, file.placeOn(wall.id));
  const started = await wall.start({ kind: AGENT, state: "active", reason: "starts an agent to read" });
  const kinds = await f.kinds(signer);
  assert.equal(kinds.organization, wall.id);
  const agent = kinds.kinds.find((each) => each.name === "Agent");
  assert.ok(agent !== undefined && agent.className === "agent" && agent.version === 1 && agent.record !== null, "the Agent kind is held with its record body");
  const units = await f.unitsOf(signer, "Agent");
  assert.ok(units.units.some((each) => each.unit === started.unit && each.version === 1 && each.kind === "Agent"), "the started unit is listed under its kind");
  const versions = await f.unitVersions(signer, started.unit);
  assert.equal(versions.unit, started.unit);
  assert.equal(versions.kind, "Agent");
  assert.ok(versions.versions.length >= 1 && versions.versions[0]?.transaction === started.transaction, "its first version is the start's transaction");
  const refusal = await refusedBy(f.unitsOf(signer, "NoSuchKind"));
  assert.equal(refusal.came.case, "front");
  assert.equal(refusal.status, 404);
});

test("a developer's JSON body is an act: a fact declared, a unit started, a fact stated and a measure declared, each read back", async () => {
  const f = front();
  const { wall, path } = await foundWall(f, "sandbox", "body");
  const signer = new Signer(readKeyFile(path).key, readKeyFile(path).placeOn(wall.id));
  const note = issueId();
  const declared = await f.actBody(signer, {
    ...emptyBody("declares a note"),
    declarations: [{ fact: { attribute: note, required: false, limits: { type: "text", shortest: 0, longest: 100, format: ["digit", "letter", "space", "punctuation"], choices: "any" } } }, { measure: issueId() }],
  });
  assert.equal((await wall.outcome(declared.transaction)).outcome, "applied");
  const started = await f.actBody(signer, { ...emptyBody("starts an agent"), starts: [{ kind: "Agent", version: 1, facts: [{ attribute: STATE, value: { type: "text", value: "active" }, stance: "assert" }] }] });
  const units = await f.unitsOf(signer, "Agent");
  const mine = units.units.find((each) => each.transaction === started.transaction);
  assert.ok(mine !== undefined, "the unit the body started is listed under its kind");
  // The Agent kind describes no note: the engine's own check refuses the fact, by the body path as by the binary one, and records it.
  const refused = await refusedBy(f.actBody(signer, { ...emptyBody("states a note"), changes: [{ target: { unit: mine.unit }, facts: [{ attribute: note, value: { type: "text", value: "hello" }, stance: "assert" }] }] }));
  wanted(refused, "JG1205", 409, "refused");
  assert.equal((await wall.current(mine.unit, note)), null, "a refused fact is read nowhere");
  assert.equal((await f.unitVersions(signer, mine.unit)).versions.length, 1, "the refused act made no version");
  await assert.rejects(() => f.actBody(signer, { ...emptyBody("two operations"), starts: [{ kind: "Agent", version: 1, facts: [] }], keys_ended: [issueId()] }), BodyOperationNotOne);
});

test("a read signed for one kind's name is no read of another", async () => {
  const f = front();
  const { wall, path } = await foundWall(f, "sandbox", "named");
  const file = readKeyFile(path);
  const signer = new Signer(file.key, file.placeOn(wall.id));
  const header = JSON.stringify(proofBody(signer.proof(readNamedHash(Asked.Units, wall.id, "Agent"))));
  const sent = await fetch(`${need("JOWGIK_FRONT_URL")}/v1/walls/${wall.id}/units?kind=Other`, { headers: { [PROOF_HEADER]: header } });
  assert.notEqual(sent.status, 200, "the proof over Agent does not read Other");
});

test("a request that reaches no front is a transport error naming it, not a swallowed one", async () => {
  const dead = createServer();
  await new Promise<void>((done) => dead.listen(0, "127.0.0.1", done));
  const port = portOf(dead);
  await new Promise<void>((done) => dead.close(() => done()));
  const gone = await new Front(`http://127.0.0.1:${port}`).contract().then(
    () => new Error("answered"),
    (raised: Error) => raised,
  );
  assert.ok(gone instanceof SregTransportError, String(gone));
});

/** The error `attempt` raises against a server that answers `status` with `body`. */
async function answeredWith(status: number, body: string, attempt: (front: Front) => Promise<unknown>): Promise<Error> {
  const server = createServer((_request, reply) => {
    reply.writeHead(status, { "content-type": "application/json" });
    reply.end(body);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  try {
    return await attempt(new Front(`http://127.0.0.1:${portOf(server)}`)).then(
      () => new Error("answered"),
      (raised: Error) => raised,
    );
  } finally {
    await new Promise<void>((done) => server.close(() => done()));
  }
}

test("an answer that is not the contract's is a wire error naming the field, never a default", async () => {
  const shapes: Array<{ readonly body: string; readonly why: string }> = [
    { body: JSON.stringify({ environment: "sandbox" }), why: "no field wall" },
    { body: JSON.stringify({ wall: 7, environment: "sandbox" }), why: "field wall is not text" },
    { body: JSON.stringify({ wall: issueId(), environment: "elsewhere" }), why: "neither sandbox nor live" },
    { body: "not json", why: "not JSON" },
  ];
  const portal = new Signer(await OriginKey.generate(), { organization: issueId(), origin: issueId(), keyId: issueId(), agent: issueId(), action: issueId() });
  for (const shape of shapes) {
    const failure = await answeredWith(200, shape.body, (f) => f.issueOrganization(portal, "sandbox"));
    assert.ok(failure instanceof WireError && failure.message.includes(shape.why), `${shape.body}: ${String(failure)}`);
  }
  const odd = await answeredWith(403, JSON.stringify({ code: "forbidden" }), (f) => f.contract());
  assert.ok(odd instanceof WireError && odd.message.includes("not a JG code"), String(odd));
  const unlisted = await answeredWith(409, JSON.stringify({ outcome: "shrugged", code: "JG1" }), (f) => f.contract());
  assert.ok(unlisted instanceof WireError && unlisted.message.includes("none the front names"), String(unlisted));
});

test("the SDK's proofs are the jowgik command's byte for byte: a read, an outcome, a second factor and a platform request", async () => {
  const f = front();
  const { wall, path } = await foundWall(f, "sandbox", "parity");
  const file = readKeyFile(path);
  const signer = new Signer(file.key, file.placeOn(wall.id));
  const claim = issueId();
  const unit = issueId();
  const read = new Fields("read", cli(["read", "--key", path, "--wall", wall.id, "--unit", unit, "--claim", claim], ""));
  assert.deepEqual(read.object("proof").toJson(), { ...proofBody(signer.proofOfClaim(claim, readHash(Asked.Facts, unit))) });
  const transaction = issueId();
  const outcome = new Fields("outcome", cli(["outcome", "--key", path, "--wall", wall.id, "--transaction", transaction, "--claim", claim], ""));
  assert.deepEqual(outcome.object("proof").toJson(), { ...proofBody(signer.proofOfClaim(claim, readHash(Asked.Outcome, transaction))) });

  const ids = await f.platform();
  const portalPath = need("JOWGIK_PORTAL_KEY_FILE");
  cli(["keys", "place", "--key", portalPath, "--wall", ids.organization, "--origin", ids.origin, "--id", ids.key, "--agent", ids.agent, "--action", ids.action], "");
  const portalFile = readKeyFile(portalPath);
  const portal = new Signer(portalFile.key, portalFile.placeOn(ids.organization));
  const at = BigInt(Date.now()) * 1000n;
  const factor = new Fields("factor", cli(["factor", "--key", portalPath, "--wall", wall.id, "--at", at.toString(), "--claim", claim], ""));
  assert.deepEqual(factor.object("proof").toJson(), { ...proofBody(portal.proofOfClaim(claim, factorHash(wall.id, at))) });
  const body = JSON.stringify({ account: "a", organization: "b" });
  const platform = cli(["sign-platform", "--key", portalPath, "--method", "POST", "--path", "/v1/platform/developer", "--claim", claim], body);
  assert.deepEqual(platform, { ...proofBody(portal.proofOfClaim(claim, requestHash("POST", "/v1/platform/developer", utf8(body)))) });
});

test("the platform: a developer starts, a product is made with its three walls, a developer joins; a forged portal proof is refused JG411", async () => {
  const f = front();
  const ids = await f.platform();
  const portalFile = readKeyFile(need("JOWGIK_PORTAL_KEY_FILE"));
  const portal = new Signer(portalFile.key, { organization: ids.organization, origin: ids.origin, keyId: ids.key, agent: ids.agent, action: ids.action });
  const started = await f.startDeveloper(portal, { account: `account-${issueId()}`, organization: "Acme" });
  const project = await signedFounding(f, "live", "project");
  const live = await signedFounding(f, "live", "live");
  const sandbox = await signedFounding(f, "sandbox", "sandbox");
  const made = await f.addProduct(portal, { developer: started.developer, organization: started.organization, name: "Ledger", project: project.body, live: live.body, sandbox: sandbox.body });
  assert.equal(made.name, "Ledger");
  assert.equal(made.projectOrganization, project.wall);
  assert.equal(made.liveOrganization, live.wall);
  assert.equal(made.sandboxOrganization, sandbox.wall);
  const listed = await f.productsOf(portal, started.organization);
  assert.equal(listed.organization, started.organization);
  assert.equal(listed.products.length, 1);
  const only = listed.products[0];
  assert.equal(only === undefined ? null : only.product, made.product);
  assert.deepEqual(only === undefined ? null : only.name, { case: "stated", bytes: utf8("Ledger") });
  const other = await f.startDeveloper(portal, { account: `account-${issueId()}`, organization: "Beta" });
  const joining = await signedFounding(f, "sandbox", "joining");
  const added = await f.addMember(portal, made.product, { developer: other.developer, sandbox: joining.body });
  assert.equal(added.sandboxOrganization, joining.wall);
  const forged = new Signer(await OriginKey.generate(), portal.place);
  wanted(await refusedBy(f.productsOf(forged, started.organization)), "JG411", 403, "front");
  const unproven = await fetch(`${need("JOWGIK_FRONT_URL")}/v1/platform/products?organization=${started.organization}`);
  assert.equal(unproven.status, 400);
  const words = new Fields("the refusal", parseJson(await unproven.text()));
  assert.equal(words.text("code"), "JG1513");
  assert.ok(words.text("says").length > 0 && words.text("next").length > 0, "the refusal carries its words and its next step");
});

function held(json: Json | undefined, what: string): Json {
  if (json === undefined) {
    throw new Error(`the contract shows no ${what}`);
  }
  return json;
}

/** The dotted names of the leaves of an answer's schema as the contract shows it: a list adds no name for its elements, a list of texts, ids or bytes is one leaf. */
function answerPaths(fields: Json, prefix: string): string[] {
  return Object.entries(objectOf(fields)).flatMap(([name, schema]) => {
    const here = prefix === "" ? name : `${prefix}.${name}`;
    const shown = objectOf(schema);
    if (shown["fields"] !== undefined) {
      return answerPaths(shown["fields"], here);
    }
    const element = shown["type"] === "list" ? objectOf(held(shown["of"], `elements of ${here}`)) : null;
    if (element !== null && element["fields"] !== undefined) {
      return answerPaths(element["fields"], here);
    }
    return [here];
  });
}

/** How many bytes a base64 field of the contract holds, by the words it says it holds. */
function bytesOf(holds: Json | undefined): number {
  const says = typeof holds === "string" ? holds : "";
  return says.includes("64 bytes") ? 64 : says.includes("32 bytes") ? 32 : 1;
}

/** An answer written from the contract's schema of it: each field present, each of the type and the size the contract says. */
function sampleOf(fields: Json): Json {
  const made: { [name: string]: Json } = {};
  for (const [name, schema] of Object.entries(objectOf(fields))) {
    made[name] = sampleField(name, objectOf(schema));
  }
  return made;
}

function sampleField(name: string, shown: { [name: string]: Json }): Json {
  if (shown["fields"] !== undefined) {
    return sampleOf(shown["fields"]);
  }
  switch (shown["type"]) {
    case "id":
      return issueId();
    case "flag":
      return true;
    case "text":
      return "text";
    case "base64":
      return toBase64(new Uint8Array(bytesOf(shown["holds"])).fill(1));
    case "integer":
      // A fact's value is stored as bytes (type 5); every other count is one, which is also the number of the asserted stance.
      return name === "value_type" ? 5 : 1;
    case "list":
      return [sampleField(name, objectOf(held(shown["of"], `elements of ${name}`)))];
    default:
      throw new Error(`the contract shows a type this test cannot write: ${JSON.stringify(shown)}`);
  }
}

/** Fields that note each leaf an answer's reader asks for, by the dotted name the contract's schema gives it. */
class Watched extends Fields {
  constructor(where: string, json: Json, readonly seen: Set<string>, readonly at: string) {
    super(where, json);
  }

  #named(name: string): string {
    return this.at === "" ? name : `${this.at}.${name}`;
  }

  #leaf(name: string): void {
    this.seen.add(this.#named(name));
  }

  override text(name: string): string {
    this.#leaf(name);
    return super.text(name);
  }

  override number(name: string): number {
    this.#leaf(name);
    return super.number(name);
  }

  override boolean(name: string): boolean {
    this.#leaf(name);
    return super.boolean(name);
  }

  override texts(name: string): string[] {
    this.#leaf(name);
    return super.texts(name);
  }

  override object(name: string): Fields {
    const inner = super.object(name);
    return new Watched(inner.where, inner.toJson(), this.seen, this.#named(name));
  }

  override list(name: string): Fields[] {
    return super.list(name).map((each) => new Watched(each.where, each.toJson(), this.seen, this.#named(name)));
  }
}

test("the answers follow the contract: each read route's answer, written from the front's own schema, is read by the SDK field for field", async () => {
  const contract = await front().contract();
  const readers = new Map<string, (fields: Fields) => object>([
    ["/v1/walls/{wall}/nodes/{node}/members", nodeMembersOf],
    ["/v1/walls/{wall}/units", kindUnitsOf],
    ["/v1/walls/{wall}/units/{unit}/versions", unitVersionsOf],
    ["/v1/walls/{wall}/kinds", organizationKindsOf],
    ["/v1/walls/{wall}/heads/{number}", signedHeadOf],
    ["/v1/walls/{wall}/kinds/{kind}/declaring", kindDeclaringOf],
  ]);
  const answering = contract.routes.map((each) => new Fields("a route of the contract", each)).filter((each) => each.has("answer"));
  assert.deepEqual(sorted(answering.map((each) => each.text("path"))), sorted([...readers.keys()]), "the routes that show an answer are the six the SDK reads");
  for (const each of answering) {
    const reader = readers.get(each.text("path"));
    assert.notEqual(reader, undefined, each.text("path"));
    const schema = each.object("answer").toJson();
    const seen = new Set<string>();
    if (reader !== undefined) {
      reader(new Watched(each.text("path"), sampleOf(schema), seen, ""));
    }
    assert.deepEqual(sorted([...seen]), sorted(answerPaths(schema, "")), `the fields the SDK reads of ${each.text("path")}`);
  }
});

test("a head is read by a signed read of its number: a number nobody signed is JG1531, a path that is no number from 1 is JG1530, and the read is the wall's and the number's alone", async () => {
  const f = front();
  const first = await foundWall(f, "sandbox", "heads");
  const second = await foundWall(f, "sandbox", "heads-other");
  const file = readKeyFile(first.path);
  const signer = new Signer(file.key, file.placeOn(first.wall.id));
  // No sealer runs beside this front, so no commit of the wall has a signed head: the proof is proven first, then the store is asked.
  wanted(await refusedBy(f.head(signer, 1n)), "JG1531", 404, "front");
  wanted(await refusedBy(f.head(signer, 9_223_372_036_854_775_807n)), "JG1531", 404, "front");
  wanted(await refusedBy(f.head(signer, 0n)), "JG1530", 400, "front");
  wanted(await refusedBy(f.head(signer, -1n)), "JG1530", 400, "front");
  wanted(await refusedBy(f.head(new Signer(await OriginKey.generate(), signer.place), 1n)), "JG411", 403, "front");
  const own = file.placeOn(first.wall.id);
  wanted(await refusedBy(f.head(new Signer(file.key, { ...own, organization: second.wall.id }), 1n)), "JG405", 403, "front");
  wanted(await refusedBy(f.head(new Signer(file.key, { ...own, organization: issueId() }), 1n)), "JG1505", 404, "front");
  // A read signed for one number is no read of another, and a read of the wall alone is no read of a number.
  const sent = async (number: string, hash: Uint8Array): Promise<{ readonly code: string; readonly status: number }> => {
    const header = JSON.stringify(proofBody(signer.proof(hash)));
    const reply = await fetch(`${need("JOWGIK_FRONT_URL")}/v1/walls/${first.wall.id}/heads/${number}`, { headers: { [PROOF_HEADER]: header } });
    return { code: new Fields("the refusal", parseJson(await reply.text())).text("code"), status: reply.status };
  };
  assert.deepEqual(await sent("1", readNumberedHash(Asked.Heads, first.wall.id, 2n)), { code: "JG411", status: 403 });
  assert.deepEqual(await sent("1", readHash(Asked.Heads, first.wall.id)), { code: "JG411", status: 403 });
  assert.deepEqual(await sent("1", readNumberedHash(Asked.Heads, first.wall.id, 1n)), { code: "JG1531", status: 404 });
  for (const written of ["one", "1.5", "9223372036854775808"]) {
    assert.deepEqual(await sent(written, readHash(Asked.Heads, first.wall.id)), { code: "JG1530", status: 400 }, written);
  }
});

test("a kind's declaring act is read by a signed read of its name: a kind nobody declared is JG1529, one the sealer has not signed is JG1531, a percent-encoded name is the name it encodes, and the read is the name's alone", async () => {
  const f = front();
  const { wall, path } = await foundWall(f, "sandbox", "declaring");
  const file = readKeyFile(path);
  const signer = new Signer(file.key, file.placeOn(wall.id));
  wanted(await refusedBy(f.kindDeclaring(signer, "Nothing")), "JG1529", 404, "front");
  wanted(await refusedBy(f.kindDeclaring(signer, "Agent")), "JG1531", 404, "front");
  wanted(await refusedBy(f.kindDeclaring(signer, "Not a kind / at all")), "JG1529", 404, "front");
  wanted(await refusedBy(f.kindDeclaring(new Signer(await OriginKey.generate(), signer.place), "Agent")), "JG411", 403, "front");
  const sent = async (segment: string, hash: Uint8Array): Promise<{ readonly code: string; readonly status: number }> => {
    const header = JSON.stringify(proofBody(signer.proof(hash)));
    const reply = await fetch(`${need("JOWGIK_FRONT_URL")}/v1/walls/${wall.id}/kinds/${segment}/declaring`, { headers: { [PROOF_HEADER]: header } });
    return { code: new Fields("the refusal", parseJson(await reply.text())).text("code"), status: reply.status };
  };
  assert.deepEqual(await sent("A%67ent", readNamedHash(Asked.Declaring, wall.id, "Agent")), { code: "JG1531", status: 404 }, "A%67ent is Agent: the proof over Agent holds and the kind exists, unsigned");
  assert.deepEqual(await sent("Agent", readNamedHash(Asked.Declaring, wall.id, "Other")), { code: "JG411", status: 403 }, "a proof over another name");
  assert.deepEqual(await sent("Agent", readNamedHash(Asked.Units, wall.id, "Agent")), { code: "JG411", status: 403 }, "a read of the units of Agent is no read of its declaring");
  assert.deepEqual(await sent("Agent", readNamedHash(Asked.Declaring, wall.id, "Agent")), { code: "JG1531", status: 404 });
});
