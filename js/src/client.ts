// The typed client: one function per front route (ADR 0005 section 5; crates/front/src/route.rs), typed requests and answers. A
// signed route takes the `Signer` that signs it as claim.rs signs: no bearer token, no second proof path. Every answer is read by
// its fields (`Fields`), a refusal is a `SregRefusal` and an answer that is not the contract's is a `WireError`.

import { KindDeclaring, kindDeclaringOf, SignedHead, signedHeadOf } from "./anchored.js";
import { bodyHash, bodyOperation, DeveloperBody } from "./body.js";
import { Claim, Custom, Received, signClaim, Signer } from "./claim.js";
import { actionOf, Operation, SignedCommand } from "./command.js";
import { DeployAnswer, deployAnswerOf } from "./deploy.js";
import { DeployBody, lookedHash, NamedActRequest, NamedReadRequest, placeHash, writtenHash } from "./developer.js";
import { KeyPlace, keyPlaceOf } from "./place.js";
import { QUERY, queryHash } from "./query.js";
import { SecretKey } from "./secretkey.js";
import { causeOf, checkedCode, DefinitionsPlace, SregRefusal, SregTransportError, RefusalCase, RefusalCause } from "./errors.js";
import { NamedUnit, namedUnitOf, Translated, translatedOf } from "./named.js";
import { decodeValue, FactValue, Stance, stanceOf } from "./fact.js";
import { Id, issueId, parseId } from "./id.js";
import { Fields, Json, parseJson, WireError } from "./json.js";
import { KindUnits, kindUnitsOf, NodeMembers, nodeMembersOf, UnitVersions, unitVersionsOf, OrganizationKinds, organizationKindsOf } from "./reads.js";
import { fromBase64, toBase64, utf8 } from "./octets.js";
import {
  ActBody,
  Asked,
  BodyActBody,
  Environment,
  FactoredActBody,
  factorHash,
  FactorBody,
  IssueBody,
  CreationBody,
  KIND,
  MemberBody,
  ORGANIZATION,
  pathOf,
  PROOF_HEADER,
  ProductBody,
  proofBody,
  readHash,
  readNamedHash,
  readNumberedHash,
  ReadBody,
  requestHash,
  Route,
  routes,
  StartBody,
} from "./wire.js";

/** An act the engine applied: its transaction and its time in microseconds. */
export interface Applied {
  readonly transaction: Id;
  readonly time: bigint;
}

/** An organization's creation, applied, with the name of its first key (`jk_key_test_` or `jk_key_live_` and 24 letters). */
export interface Created extends Applied {
  readonly keyName: string;
}

/** An organization the engine issued, not yet created. */
export interface IssuedOrganization {
  readonly organization: Id;
  readonly environment: Environment;
}

/** A fact a unit holds, as a read shows it: its stance and the transaction that stated it. */
export interface HeldFact {
  readonly attribute: Id;
  readonly value: FactValue;
  readonly stance: Stance;
  readonly transaction: Id;
}

export interface UnitFacts {
  readonly unit: Id;
  readonly facts: readonly HeldFact[];
}

/** A transaction as the record holds it, with the trigger and the agent that made it. `code` is the refusal's code, null for an applied act. */
export interface TransactionOutcome {
  readonly transaction: Id;
  readonly outcome: "applied" | "refused";
  readonly code: string | null;
  readonly reason: string;
  readonly time: bigint;
  readonly trigger: Id;
  readonly agent: Id;
  readonly action: Id;
}

/** One difference a replay found between the stored record and the record run again. */
export interface Finding {
  readonly act: Id;
  readonly sequence: number;
  readonly difference: Json;
}

export interface Replay {
  readonly organization: Id;
  readonly acts: number;
  readonly findings: readonly Finding[];
}

/** The ids a portal names in its claims on the platform organization (`GET /v1/platform`). */
export interface PlatformIds {
  readonly organization: Id;
  readonly origin: Id;
  readonly agent: Id;
  readonly action: Id;
  readonly key: Id;
}

export interface DeveloperStarted {
  readonly developer: Id;
  readonly organization: Id;
  readonly membership: Id;
}

export interface ProductMade {
  readonly product: Id;
  readonly name: string;
  readonly projectOrganization: Id;
  readonly liveOrganization: Id;
  readonly sandboxOrganization: Id;
  readonly creations: { readonly project: Id; readonly live: Id; readonly sandbox: Id };
}

export interface MemberAdded {
  readonly product: Id;
  readonly developer: Id;
  readonly sandboxOrganization: Id;
  readonly creation: Id;
}

/** A fact of a product's record: the value as its stored bytes in base64, or that the unit states none. */
export type StatedFact = { readonly case: "stated"; readonly bytes: Uint8Array } | { readonly case: "unstated" };

export interface ProductListed {
  readonly product: Id;
  readonly name: StatedFact;
  readonly projectOrganization: StatedFact;
  readonly liveOrganization: StatedFact;
}

export interface ProductList {
  readonly organization: Id;
  readonly products: readonly ProductListed[];
}

/** The routes' contract as the front shows it, read by field. */
export interface Contract {
  readonly version: number;
  readonly routes: readonly Json[];
  readonly proof: Json;
}

interface Sent {
  readonly status: number;
  readonly fields: Fields;
}



/** The default total wait for a paused product to wake, in milliseconds (SREG_COLD_START_MS overrides it). */
const ENVIRONMENT = (globalThis as { process?: { env?: { SREG_COLD_START_MS?: string } } }).process?.env;
const CONFIGURED_COLD_START = ENVIRONMENT === undefined ? undefined : ENVIRONMENT.SREG_COLD_START_MS;
export const COLD_START_MS = CONFIGURED_COLD_START === undefined ? 15000 : Number(CONFIGURED_COLD_START);

/** The one fetch of the SDK: a connection failure is a transport error, and the gate's waking answers (403 unproven, 503 with Retry-After) are retried until the product wakes or the cap passes. The unsigned contract read wakes a paused product because the gate refuses a place ask there; it is sent once, plainly, before the first retry. */
export async function fetchWithWake(url: string, init: RequestInit, method: string, target: string, wake = true, coldStartMs = COLD_START_MS): Promise<{ status: number; text: string }> {
  const started = Date.now();
  let warmed = false;
  let step = 0;
  for (;;) {
    let reply: Response;
    try {
      reply = await fetch(url, init);
    } catch (failure) {
      throw new SregTransportError(method, target, failure instanceof Error ? failure : new Error("the connection failed"));
    }
    const text = await reply.text();
    const hint = wakeDelaySeconds(reply.status, text, reply.headers.get("retry-after"));
    if (!wake || hint === null) {
      return { status: reply.status, text };
    }
    if (reply.status === 403 && !warmed) {
      warmed = true;
      if (url.endsWith(target)) {
        try {
          await fetchWithWake(url.slice(0, url.length - target.length) + "/v1/contract", { method: "GET" }, "GET", "/v1/contract", false);
        } catch (failure) {
          // the warm read failing leaves the next retry to answer for the product
        }
      }
      continue;
    }
    const elapsed = Date.now() - started;
    if (elapsed >= coldStartMs) {
      throw new SregTransportError(method, target, new Error("the product did not wake within " + elapsed + " ms: the gate answered " + reply.status));
    }
    const backoff = Math.min(1000 * 2 ** step, coldStartMs - elapsed);
    const waitMs = reply.status === 503 && reply.headers.get("retry-after") !== null ? Math.min(hint * 1000, coldStartMs - elapsed) : Math.max(backoff, hint * 1000);
    step += 1;
    await sleep(Math.min(waitMs, coldStartMs - elapsed));
  }
}

/** Seconds to wait before the one retry of a waking product's answer, or null when the answer is not the gate's wake answer. */
export function wakeDelaySeconds(status: number, text: string, retryAfter: string | null): number | null {
  if (status === 503 && retryAfter !== null) {
    const seconds = Number(retryAfter);
    return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 5) : 1;
  }
  if (status === 403 && text.trim() === '{"refused":"unproven"}') {
    return 1;
  }
  return null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class Front {
  readonly #base: string;
  readonly #coldStartMs: number;

  /** A client of the front at `baseUrl`, such as `http://127.0.0.1:8080`; `coldStartMs` caps the wait for a paused product to wake. */
  constructor(baseUrl: string, coldStartMs: number = COLD_START_MS) {
    this.#base = baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl;
    this.#coldStartMs = coldStartMs;
  }

  async #send(route: Route, target: string, headers: { [name: string]: string }, body: string | null): Promise<Sent> {
    const init: RequestInit = { method: route.method, headers: { "content-type": "application/json", ...headers } };
    if (body !== null) {
      init.body = body;
    }
    const answer = await fetchWithWake(`${this.#base}${target}`, init, route.method, target, true, this.#coldStartMs);
    return { status: answer.status, fields: new Fields(`${route.method} ${target}`, parseJson(answer.text)) };
  }

  /** A 200 answer's fields, or the refusal a non-200 answer is. */
  async #answered(route: Route, target: string, headers: { [name: string]: string }, body: string | null): Promise<Fields> {
    const sent = await this.#send(route, target, headers, body);
    if (sent.status === 200) {
      return sent.fields;
    }
    throw refusalOf(sent);
  }

  /** `GET /v1/contract`: the routes and their shapes, versioned. */
  async contract(): Promise<Contract> {
    const fields = await this.#answered(routes.contract, pathOf(routes.contract, {}), {}, null);
    const list = fields.list("routes");
    return { version: fields.number("version"), routes: list.map((each) => each.toJson()), proof: fields.object("proof").toJson() };
  }

  /** `POST /v1/walls`: on the portal's order (its proof over the request, as every platform request's), the engine issues an organization of this environment, which its first agent's creation act names. */
  async issueOrganization(portal: Signer, environment: Environment): Promise<IssuedOrganization> {
    const body: IssueBody = { environment };
    const fields = await this.#portal(routes.organizations, pathOf(routes.organizations, {}), portal, JSON.stringify(body));
    return { organization: parseId(fields.text("wall")), environment: environmentOf(fields.text("environment")) };
  }

  /** `POST /v1/walls/{wall}/founding`: on the portal's order (its proof over the request, as every platform request's), the organization created with its first key and its creation act. */
  async createOrganization(portal: Signer, organization: Id, creation: CreationBody): Promise<Created> {
    const fields = await this.#portal(routes.creation, pathOf(routes.creation, { wall: organization }), portal, JSON.stringify(creation));
    return { ...applied(fields), keyName: fields.text("key") };
  }

  /** `POST /v1/walls/{wall}/acts`: a signed command applied by the organization's writer. */
  async act(organization: Id, command: SignedCommand): Promise<Applied> {
    const body: ActBody = { command: toBase64(command.bytes) };
    return applied(await this.#answered(routes.acts, pathOf(routes.acts, { wall: organization }), {}, JSON.stringify(body)));
  }

  /** `POST /v1/walls/{wall}/acts` in the developer's own form: the body as JSON text, its hash signed by `signer` under the action of the one operation it does, under the caller's idempotency key when given. */
  async actBody(signer: Signer, body: DeveloperBody, idempotencyKey?: string): Promise<Applied> {
    return this.actText(signer, JSON.stringify(body), bodyOperation(body), idempotencyKey);
  }

  /** `POST /v1/walls/{wall}/acts` for a body whose exact text is given: its hash signed by `signer` under the action of `operation`, the one operation the body calls. With `idempotencyKey`, the claim carries it as its custom key. */
  async actText(signer: Signer, text: string, operation: Operation, idempotencyKey?: string): Promise<Applied> {
    const hash = bodyHash(text);
    const place = signer.place;
    const custom: Custom = idempotencyKey === undefined ? { case: "absent" } : { case: "key", text: idempotencyKey };
    const claim: Claim = { organization: place.organization, id: issueId(), origin: place.origin, agent: place.agent, action: actionOf(operation), payload: hash, custom };
    const sent: BodyActBody = { body: text, hash: toBase64(hash), proof: proofBody(signClaim(signer.key, place.keyId, claim)) };
    return applied(await this.#answered(routes.acts, pathOf(routes.acts, { wall: place.organization }), {}, JSON.stringify(sent)));
  }

  /** `POST /v1/walls/{wall}/deploy`: the project's definitions moved toward an environment's wall; the answer of a call that applied an act the engine refused is a 409 that holds the answer, and is read as one. */
  async deploy(project: Id, body: DeployBody): Promise<DeployAnswer> {
    const route = routes.deploy;
    const target = pathOf(route, { wall: project });
    const sent = await this.#send(route, target, {}, JSON.stringify(body));
    if (sent.status === 200 || (sent.status === 409 && !sent.fields.has("code"))) {
      return deployAnswerOf(sent.fields);
    }
    throw refusalOf(sent);
  }

  /** `GET /v1/keys/{key}/place`: where `secret`'s key signs, proven by `signer`, the key on its project wall under any agent and action (the front proves the key as the claim's own agent). */
  async place(signer: Signer, secret: SecretKey): Promise<KeyPlace> {
    const route = routes.place;
    return keyPlaceOf(await this.#signedGet(route, pathOf(route, { key: secret.id }), signer, placeHash(secret.id)), secret);
  }

  /** `POST /v1/walls/{wall}/acts/named`: a body written with names turned into the body the engine reads, by a proof `signer` signs over the text. */
  async translate(signer: Signer, project: Id, text: string): Promise<Translated> {
    const route = routes.namedAct;
    const wall = signer.place.organization;
    const body: NamedActRequest = { project, body: text, proof: proofBody(signer.proof(writtenHash(wall, text))) };
    return translatedOf(await this.#answered(route, pathOf(route, { wall }), {}, JSON.stringify(body)));
  }

  /** `POST /v1/walls/{wall}/units/{unit}/named`: a unit read by the fact names asked, by a proof `signer` signs over the unit and the names. */
  async namedUnit(signer: Signer, project: Id, unit: Id, names: readonly string[]): Promise<NamedUnit> {
    const route = routes.namedUnit;
    const wall = signer.place.organization;
    const body: NamedReadRequest = { project, names, proof: proofBody(signer.proof(lookedHash(unit, names))) };
    return namedUnitOf(await this.#answered(route, pathOf(route, { wall, unit }), {}, JSON.stringify(body)));
  }

  /** `POST /v1/walls/{wall}/acts` for a live key's act: the command with the portal's word that a second factor was passed. */
  async actFactored(organization: Id, command: SignedCommand, factor: { readonly at: bigint; readonly proof: Received }): Promise<Applied> {
    const second: FactorBody = { at: Number(factor.at), proof: proofBody(factor.proof) };
    const body: FactoredActBody = { command: toBase64(command.bytes), second_factor: second };
    return applied(await this.#answered(routes.acts, pathOf(routes.acts, { wall: organization }), {}, JSON.stringify(body)));
  }

  /** `POST /v1/walls/{wall}/reads`: the facts a unit holds now, by a read `signer` signs. */
  async readFacts(signer: Signer, unit: Id): Promise<UnitFacts> {
    const body: ReadBody = { unit, proof: proofBody(signer.proof(readHash(Asked.Facts, unit))) };
    const wall = signer.place.organization;
    const fields = await this.#answered(routes.reads, pathOf(routes.reads, { wall }), {}, JSON.stringify(body));
    return {
      unit: parseId(fields.text("unit")),
      facts: fields.list("facts").map((each) => ({
        attribute: parseId(each.text("attribute")),
        value: decodeValue(each.number("type"), fromBase64(each.text("value"))),
        stance: stanceOf(each.number("stance")),
        transaction: parseId(each.text("transaction")),
      })),
    };
  }

  /** `GET /v1/walls/{wall}/outcomes/{transaction}`: the transaction's outcome as the record holds it, by a read `signer` signs. */
  async outcome(signer: Signer, transaction: Id): Promise<TransactionOutcome> {
    const wall = signer.place.organization;
    const header = JSON.stringify(proofBody(signer.proof(readHash(Asked.Outcome, transaction))));
    const fields = await this.#answered(routes.outcome, pathOf(routes.outcome, { wall, transaction }), { [PROOF_HEADER]: header }, null);
    const outcome = fields.text("outcome");
    if (outcome !== "applied" && outcome !== "refused") {
      throw new WireError(fields.where, `outcome ${JSON.stringify(outcome)} is neither applied nor refused`);
    }
    return {
      transaction: parseId(fields.text("transaction")),
      outcome,
      code: fields.isNull("code") ? null : checkedCode(fields.text("code"), fields.where),
      reason: fields.text("reason"),
      time: BigInt(fields.number("time")),
      trigger: parseId(fields.text("trigger")),
      agent: parseId(fields.text("agent")),
      action: parseId(fields.text("action")),
    };
  }

  /** `GET /v1/walls/{wall}/replay`: every stored act of the wall run again, each difference named, by a read `signer` signs. */
  async replay(signer: Signer): Promise<Replay> {
    const wall = signer.place.organization;
    const header = JSON.stringify(proofBody(signer.proof(readHash(Asked.Replay, wall))));
    const fields = await this.#answered(routes.replay, pathOf(routes.replay, { wall }), { [PROOF_HEADER]: header }, null);
    return {
      organization: parseId(fields.text("wall")),
      acts: fields.number("acts"),
      findings: fields.list("findings").map((each) => ({ act: parseId(each.text("act")), sequence: each.number("sequence"), difference: each.object("difference").toJson() })),
    };
  }

  /** A signed read of a wall by a GET: the proof of `hash` in the header, the answer's fields. */
  async #signedGet(route: Route, target: string, signer: Signer, hash: Uint8Array): Promise<Fields> {
    const header = JSON.stringify(proofBody(signer.proof(hash)));
    return this.#answered(route, target, { [PROOF_HEADER]: header }, null);
  }

  /** `GET /v1/walls/{wall}/nodes/{node}/members`: the members of a node, each with every row that joined or left it. */
  async nodeMembers(signer: Signer, node: Id): Promise<NodeMembers> {
    const wall = signer.place.organization;
    return nodeMembersOf(await this.#signedGet(routes.nodeMembers, pathOf(routes.nodeMembers, { wall, node }), signer, readHash(Asked.Members, node)));
  }

  /** `GET /v1/walls/{wall}/units?kind={name}`: the units of a kind, each with the kind and version it is pinned to. */
  async unitsOf(signer: Signer, kind: string): Promise<KindUnits> {
    const wall = signer.place.organization;
    const target = `${pathOf(routes.unitsOf, { wall })}?${KIND}=${encodeURIComponent(kind)}`;
    return kindUnitsOf(await this.#signedGet(routes.unitsOf, target, signer, readNamedHash(Asked.Units, wall, kind)));
  }

  /** `GET /v1/walls/{wall}/units?kind={name}&query={json}`: one page of a kind's units held to the query whose exact JSON text is `text`, signed over that text. */
  async unitsQueried(signer: Signer, kind: string, text: string): Promise<Fields> {
    const wall = signer.place.organization;
    const target = `${pathOf(routes.unitsOf, { wall })}?${KIND}=${encodeURIComponent(kind)}&${QUERY}=${encodeURIComponent(text)}`;
    return this.#signedGet(routes.unitsOf, target, signer, queryHash(wall, kind, text));
  }

  /** `GET /v1/walls/{wall}/units/{unit}/versions`: every version of a unit, with its transaction, time and facts. */
  async unitVersions(signer: Signer, unit: Id): Promise<UnitVersions> {
    const wall = signer.place.organization;
    return unitVersionsOf(await this.#signedGet(routes.unitVersions, pathOf(routes.unitVersions, { wall, unit }), signer, readHash(Asked.Versions, unit)));
  }

  /** `GET /v1/walls/{wall}/kinds`: each kind version in force, with its class, body and declaring transaction. */
  async kinds(signer: Signer): Promise<OrganizationKinds> {
    const wall = signer.place.organization;
    return organizationKindsOf(await this.#signedGet(routes.kinds, pathOf(routes.kinds, { wall }), signer, readHash(Asked.Kinds, wall)));
  }

  /** `GET /v1/walls/{wall}/heads/{number}`: the sealer's signed head of the organization at the commit's number (from 1), by a read `signer` signs over that number. */
  async head(signer: Signer, number: bigint): Promise<SignedHead> {
    const wall = signer.place.organization;
    return signedHeadOf(await this.#signedGet(routes.heads, pathOf(routes.heads, { wall, number: number.toString() }), signer, readNumberedHash(Asked.Heads, wall, number)));
  }

  /** `GET /v1/walls/{wall}/kinds/{kind}/declaring`: the act that carried the kind's version in force, as the organization sealed it, by a read `signer` signs over the kind's name. */
  async kindDeclaring(signer: Signer, kind: string): Promise<KindDeclaring> {
    const wall = signer.place.organization;
    const target = pathOf(routes.kindDeclaring, { wall, kind: encodeURIComponent(kind) });
    return kindDeclaringOf(await this.#signedGet(routes.kindDeclaring, target, signer, readNamedHash(Asked.Declaring, wall, kind)));
  }

  /** `GET /v1/platform`: the ids a portal names in its claims on the platform wall. */
  async platform(): Promise<PlatformIds> {
    const fields = await this.#answered(routes.platform, pathOf(routes.platform, {}), {}, null);
    return {
      organization: parseId(fields.text("wall")),
      origin: parseId(fields.text("origin")),
      agent: parseId(fields.text("agent")),
      action: parseId(fields.text("action")),
      key: parseId(fields.text("key")),
    };
  }

  /** A platform request: the portal's proof over its method, its path with its query and its body's bytes, in the `jowgik-proof` header. */
  async #portal(route: Route, target: string, portal: Signer, body: string | null): Promise<Fields> {
    const hash = requestHash(route.method, target, utf8(body === null ? "" : body));
    const header = JSON.stringify(proofBody(portal.proof(hash)));
    return this.#answered(route, target, { [PROOF_HEADER]: header }, body);
  }

  /** `POST /v1/platform/developer`: a verified developer names their organization. */
  async startDeveloper(portal: Signer, start: StartBody): Promise<DeveloperStarted> {
    const fields = await this.#portal(routes.developer, pathOf(routes.developer, {}), portal, JSON.stringify(start));
    return { developer: parseId(fields.text("developer")), organization: parseId(fields.text("organization")), membership: parseId(fields.text("membership")) };
  }

  /** `POST /v1/platform/products`: a product with its project organization, live organization and the caller's sandbox organization. */
  async addProduct(portal: Signer, product: ProductBody): Promise<ProductMade> {
    const fields = await this.#portal(routes.products, pathOf(routes.products, {}), portal, JSON.stringify(product));
    const created = fields.object("foundings");
    return {
      product: parseId(fields.text("product")),
      name: fields.text("name"),
      projectOrganization: parseId(fields.text("project_wall")),
      liveOrganization: parseId(fields.text("live_wall")),
      sandboxOrganization: parseId(fields.text("sandbox_wall")),
      creations: { project: parseId(created.text("project")), live: parseId(created.text("live")), sandbox: parseId(created.text("sandbox")) },
    };
  }

  /** `GET /v1/platform/products?organization={id}`: every product the organization holds. */
  async productsOf(portal: Signer, organization: Id): Promise<ProductList> {
    const target = `${pathOf(routes.productsOf, {})}?${ORGANIZATION}=${organization}`;
    const fields = await this.#portal(routes.productsOf, target, portal, null);
    return {
      organization: parseId(fields.text("organization")),
      products: fields.list("products").map((each) => ({
        product: parseId(each.text("product")),
        name: statedFact(each.object("name")),
        projectOrganization: statedFact(each.object("project_wall")),
        liveOrganization: statedFact(each.object("live_wall")),
      })),
    };
  }

  /** `POST /v1/platform/products/{product}/members`: a developer joins a product and their sandbox is founded. */
  async addMember(portal: Signer, product: Id, member: MemberBody): Promise<MemberAdded> {
    const fields = await this.#portal(routes.members, pathOf(routes.members, { product }), portal, JSON.stringify(member));
    return { product: parseId(fields.text("product")), developer: parseId(fields.text("developer")), sandboxOrganization: parseId(fields.text("sandbox_wall")), creation: parseId(fields.text("founding")) };
  }
}

/** The proof of a second factor, as the portal signs it: the hash of a factor passed at `at` for an act on `organization`. */
export function factorProof(portal: Signer, organization: Id, at: bigint): { readonly at: bigint; readonly proof: Received } {
  return { at, proof: portal.proof(factorHash(organization, at)) };
}

function applied(fields: Fields): Applied {
  const outcome = fields.text("outcome");
  if (outcome !== "applied") {
    throw new WireError(fields.where, `a 200 answer whose outcome is ${JSON.stringify(outcome)}, not applied`);
  }
  return { transaction: parseId(fields.text("transaction")), time: BigInt(fields.number("time")) };
}

function environmentOf(text: string): Environment {
  if (text === "sandbox" || text === "live") {
    return text;
  }
  throw new WireError("environment", `${JSON.stringify(text)} is neither sandbox nor live`);
}

function statedFact(fields: Fields): StatedFact {
  if (fields.has("stated")) {
    return { case: "stated", bytes: fromBase64(fields.text("stated")) };
  }
  if (fields.boolean("unstated")) {
    return { case: "unstated" };
  }
  throw new WireError(fields.where, "neither stated nor unstated");
}

/** The refusal a non-200 answer is: the code, the status, and for an act the engine decided, the transaction. */
function refusalOf(sent: Sent): SregRefusal {
  const { fields, status } = sent;
  if (!fields.has("outcome")) {
    const words = fields.has("says") ? { says: fields.text("says"), next: fields.text("next") } : null;
    const cause: RefusalCause = fields.has("cause") ? causeOf(fields.object("cause")) : { case: "none" };
    const place: DefinitionsPlace = fields.has("line") ? { case: "at", line: fields.number("line"), field: fields.text("field") } : { case: "none" };
    return new SregRefusal(checkedCode(fields.text("code"), fields.where), status, { case: "front" }, words, cause, place);
  }
  const outcome = fields.text("outcome");
  const code = checkedCode(fields.text("code"), fields.where);
  let came: RefusalCase;
  switch (outcome) {
    case "unproven":
      came = { case: "unproven" };
      break;
    case "refused":
      came = { case: "refused", transaction: parseId(fields.text("transaction")), time: BigInt(fields.number("time")) };
      break;
    case "repeated":
      came = { case: "repeated", first: parseId(fields.text("transaction")), time: BigInt(fields.number("time")) };
      break;
    default:
      throw new WireError(fields.where, `outcome ${JSON.stringify(outcome)} is none the front names`);
  }
  return new SregRefusal(code, status, came);
}
