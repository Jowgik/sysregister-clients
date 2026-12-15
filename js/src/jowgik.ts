// The developer's API (ADR 0005 section 5; founder, 2026-11-27: "a developer coming from supabase will be fucked" with ids on the wire): a
// developer's backend writes and reads by kind and fact name, and moves its definitions to an environment, with one client.
//
//   const db = sreg({ url, secretKey });
//   await db.deploy(definitionsText, "sandbox");
//   const note = await db.kind("Note").start({ status: "draft", price: 500 });
//   await db.kind("Note").change(note.unit, { status: "published" });
//   const notes = await db.kind("Note").list({ facts: ["status", "price"] });
//   const one = await db.kind("Note").get(note.unit, ["status", "price"]);
//
// Every call is one act or one read signed by the developer's secret key on the environment's wall, as claim.rs signs: the front holds no
// secret and signs nothing. A refusal is a `SregRefusal` with the engine's code and, when the reply shows them, its cause and the line of
// the definitions it is on.

import { Applied, Front, Replay, TransactionOutcome } from "./client.js";
import { Acts, ActHost } from "./acts.js";
import { Agents, CommandHost, Grants } from "./grants.js";
import { begunNodeId } from "./creation.js";
import { beginNode, beginNodeBody, currentMembers, joinBody, leaveBody, membersByKind, MembersByKind, writeLink } from "./membership.js";
import { Move, entryContent } from "./money.js";
import { BegunNode, NodeClient, NodeHost, NodeKindNotHeld } from "./nodes.js";
import { KindDeclaring, SignedHead } from "./anchored.js";
import { UnitFacts, UnitVersions } from "./reads.js";
import { Defined, compileDefinitions, kindOf } from "./definitions.js";
import { DeployActBody, DeployBody, deployHash, Target } from "./developer.js";
import { AppliedAct, MoveRefused, stepCommand, StepWallForeign } from "./deploy.js";
import { Id, issueId } from "./id.js";
import { EnvironmentWallNotFounded, KeyPlace } from "./place.js";
import { changeBody, FactInput, FactNamesNeeded, NamedFactState, NamedUnit, startBody, WrittenBody } from "./named.js";
import { SecretKey } from "./secretkey.js";
import { Signer } from "./claim.js";
import { signCommand } from "./command.js";
import { callContent, callOf, OperationArguments, OperationNotDefined, OperationNotHeld } from "./operation.js";
import { toBase64 } from "./octets.js";
import { proofBody } from "./wire.js";
import { pageOf, Query, queryText } from "./query.js";

/** One page of a kind's units held to a query, each with the facts asked of it, and the cursor to send as `after` for the next page, none on the last. */
export interface ListedPage {
  readonly units: readonly ListedUnit[];
  readonly next: string | null;
}

/** How many calls of the deploy route one deploy makes: a project's facts, its kinds, the wall's facts and its moves, each asked by the answer before it. */
const DEPLOY_CALLS = 8;

/** What a call of `sreg` is given: the front's URL, the developer's secret key (its text or the key read), and optionally the definitions the client types values by. */
export interface SregOptions {
  readonly url: string;
  readonly secretKey: string | SecretKey;
  /** The definitions file's text. With it, a plain number is an amount, a time or a number as the file declares the fact, and a read with no names asks the kind's facts. */
  readonly definitions?: string;
  /** How long, in milliseconds, a call waits for a paused product to wake before a transport error; 15000 by default. */
  readonly coldStartMs?: number;
}

/** The reason an act is signed with, and its idempotency key. A call that gives no reason states what it does, in words of the call itself; a retry with the same idempotency key and the same act is answered with the recorded outcome. */
export interface Why {
  readonly reason?: string;
  readonly idempotencyKey?: string;
}

/** The deploy the key's environment is not the one asked. */
export class KeyIsOfAnotherEnvironment extends Error {
  constructor(readonly asked: Target, readonly held: Target) {
    super(`the secret key is of the ${held} environment; a deploy to ${asked} needs that environment's key`);
    this.name = "KeyIsOfAnotherEnvironment";
  }
}

/** A unit started. */
export interface StartedUnit extends Applied {
  readonly unit: Id;
}

/** A unit of a kind in a list, with the facts asked of it by name. */
export interface ListedUnit {
  readonly unit: Id;
  /** The version of the kind the unit is pinned to. */
  readonly version: number;
  readonly transaction: Id;
  readonly facts: readonly NamedFactState[];
}

/** How a deploy ended: every alternative is a case. */
export type DeployOutcome =
  | { readonly case: "done"; readonly applied: readonly AppliedAct[]; readonly calls: number }
  | { readonly case: "timed_out"; readonly kinds: readonly string[]; readonly applied: readonly AppliedAct[]; readonly calls: number }
  | { readonly case: "refused"; readonly refusal: MoveRefused; readonly applied: readonly AppliedAct[]; readonly calls: number }
  | { readonly case: "unfinished"; readonly applied: readonly AppliedAct[]; readonly calls: number };

/** What a deploy tells while it waits: the kinds the sealer has not signed yet. */
export interface DeployProgress {
  readonly case: "sealing";
  readonly kinds: readonly string[];
}

/** How a deploy waits for the sealer: the pause between calls, the time it may wait in all (a count of calls: ceil(timeoutMs / intervalMs)), and who is told. */
export interface DeployWait {
  readonly intervalMs?: number;
  readonly timeoutMs?: number;
  readonly onProgress?: (progress: DeployProgress) => void;
}

/** Where the key signs, and its signers there: on the project wall, and on the environment's wall once it is founded. */
interface Placement {
  readonly place: KeyPlace;
  readonly project: Signer;
  readonly environment: Signer | null;
}

/** The client of a developer's environment. */
export class Sreg implements NodeHost, ActHost {
  readonly #front: Front;
  readonly #key: SecretKey;
  #placed: Promise<Placement> | null = null;
  #defined: Defined | null;

  constructor(front: Front, key: SecretKey, defined: Defined | null) {
    this.#front = front;
    this.#key = key;
    this.#defined = defined;
  }

  /** The kind named `name`: its units are started, changed, listed and read by the names of its facts. */
  kind(name: string): KindClient {
    return new KindClient(this, name);
  }

  /** The membership kind named `name`: its nodes are begun, joined, left and read by the units that are their members. */
  nodeKind(name: string): NodeClient {
    return new NodeClient(this, name);
  }

  /** The builders of acts of several parts: starts, changes, retracts, joins, leaves or moves, each one act. */
  acts(): Acts {
    return new Acts(this);
  }

  /** Grants on the environment's wall: create a grant and revoke one (ADR 0009). */
  grants(): Grants {
    return new Grants(this.#commands());
  }

  /** Agents on the environment's wall: start a second agent and rotate an agent's key (ADR 0009). */
  agents(): Agents {
    return new Agents(this.#commands());
  }

  #commands(): CommandHost {
    return {
      signer: async () => (await this.#signer()).signer,
      act: (signer, content, idempotencyKey) => this.#front.act(signer.place.organization, signCommand(signer, content, idempotencyKey)),
    };
  }

  /** The units of `kind` that the transaction `transaction` started, in the order they were started. */
  async startedIn(kind: string, transaction: Id): Promise<readonly Id[]> {
    const units = await this.#front.unitsOf((await this.#signer()).signer, kind);
    return units.units.filter((each) => each.transaction === transaction).map((each) => each.unit);
  }

  /** The act that moves `moves`, one signed command: every move applied, or the engine's refusal of the whole. */
  async sendMoves(reason: string, moves: readonly Move[], idempotencyKey?: string): Promise<Applied> {
    const { signer, project } = await this.#signer();
    return this.#front.act(signer.place.organization, signCommand(signer, entryContent(reason, project, moves), idempotencyKey));
  }

  /** The outcome of the transaction `transaction`: applied or refused, with its code, reason, time, trigger, agent and action. */
  async outcome(transaction: Id): Promise<TransactionOutcome> {
    return this.#front.outcome((await this.#signer()).signer, transaction);
  }

  /** Every stored act of the wall run again, each difference named. */
  async replay(): Promise<Replay> {
    return this.#front.replay((await this.#signer()).signer);
  }

  /** The sealer's signed head of the wall at commit `number` (from 1). */
  async head(number: bigint): Promise<SignedHead> {
    return this.#front.head((await this.#signer()).signer, number);
  }

  /** The facts the unit `unit` holds now, by the signed read (`POST /v1/walls/{wall}/reads`): each with its stance and the transaction that stated it; a retraction is a line of its own. */
  async facts(unit: Id): Promise<UnitFacts> {
    return this.#front.readFacts((await this.#signer()).signer, unit);
  }

  /** Every version of the unit `unit`, with its transaction, time and facts. */
  async versions(unit: Id): Promise<UnitVersions> {
    return this.#front.unitVersions((await this.#signer()).signer, unit);
  }

  /** The act of the wall that carried the latest version of the kind `kind` in force, as the wall sealed it. */
  async declaring(kind: string): Promise<KindDeclaring> {
    return this.#front.kindDeclaring((await this.#signer()).signer, kind);
  }

  /** The act that begins a node of the membership kind `kind` at the version the wall holds, signed here and applied. */
  async beginNode(reason: string, kind: string, stateFact: string, state: string, first: Id, others: readonly Id[], idempotencyKey?: string): Promise<BegunNode> {
    const { signer, project } = await this.#signer();
    const held = (await this.#front.kinds(signer)).kinds.find((each) => each.name === kind && each.className === "membership");
    if (held === undefined) {
      throw new NodeKindNotHeld(kind);
    }
    const body = beginNodeBody(project, reason, { name: kind, version: held.version }, stateFact, state, { unit: first }, others.map((each) => ({ unit: each })));
    const applied = await beginNode(this.#front, signer, body, idempotencyKey);
    return { ...applied, node: begunNodeId(signer.place.organization, applied.transaction, 0) };
  }

  /** The act that joins `member` to `node`, signed here and applied. */
  async joinNode(reason: string, member: Id, node: Id, idempotencyKey?: string): Promise<Applied> {
    return writeLink(this.#front, (await this.#signer()).signer, joinBody(reason, { unit: member }, node), idempotencyKey);
  }

  /** The act that takes `member` out of `node`, signed here and applied. */
  async leaveNode(reason: string, member: Id, node: Id, idempotencyKey?: string): Promise<Applied> {
    return writeLink(this.#front, (await this.#signer()).signer, leaveBody(reason, { unit: member }, node), idempotencyKey);
  }

  /** The members of `node` now. */
  async nodeMembers(node: Id): Promise<readonly Id[]> {
    return currentMembers(this.#front, (await this.#signer()).signer, node);
  }

  /** The current members of `node` that are units of each kind asked. */
  async nodeMembersByKind(node: Id, kinds: readonly string[]): Promise<MembersByKind> {
    return membersByKind(this.#front, (await this.#signer()).signer, node, kinds);
  }

  /** Where the key signs, read once from the front on the first signed call (`GET /v1/keys/{key}/place`); a failed read is asked again by the next call. */
  #placement(): Promise<Placement> {
    if (this.#placed === null) {
      const asking = this.#ask();
      this.#placed = asking;
      asking.catch(() => {
        this.#placed = null;
      });
    }
    return this.#placed;
  }

  async #ask(): Promise<Placement> {
    const key = this.#key;
    // The place read names the key's id as its agent: before the wall's place answers, the key does not know its agent (crates/front/tests/keys/harness.rs, place_proof).
    const place = await this.#front.place(key.signer(key.wall, key.id, issueId()), key);
    const project = key.signer(place.project.wall, place.project.agent, issueId());
    const environment = place.environmentWall === null ? null : key.signer(place.environmentWall.wall, place.environmentWall.agent, issueId());
    return { place, project, environment };
  }

  /** The signer of the key on the environment's wall, where the data lives, and the project wall's id. */
  async #signer(): Promise<{ readonly signer: Signer; readonly project: Id }> {
    const placed = await this.#placement();
    if (placed.environment === null) {
      throw new EnvironmentWallNotFounded(placed.place.environment);
    }
    return { signer: placed.environment, project: placed.place.project.wall };
  }

  /** The act `written` stands for, translated by the front, signed here and applied, under `idempotencyKey` when given. */
  async write(written: WrittenBody, idempotencyKey?: string): Promise<Applied> {
    const { signer, project } = await this.#signer();
    const translated = await this.#front.translate(signer, project, written.text);
    return this.#front.actText(signer, translated.body, written.operation, idempotencyKey);
  }

  /**
   * Calls the operation kind `operation` of the definitions the client holds, giving each parameter its value (a fact's value, or an
   * existing unit's id for a unit parameter): everything the operation kind's steps do, a transfer among them, is one act, applied whole or
   * refused whole with the engine's code. The act is a signed command, as an act that moves value must be (JG414).
   */
  async call(operation: string, given: OperationArguments, why: Why = {}): Promise<Applied> {
    const defined = this.#defined?.operations.find((each) => each.name === operation);
    if (defined === undefined) {
      throw new OperationNotDefined(operation);
    }
    const { signer } = await this.#signer();
    const held = (await this.#front.kinds(signer)).kinds.find((each) => each.name === operation && each.className === "operation");
    if (held === undefined) {
      throw new OperationNotHeld(operation);
    }
    const reason = why.reason === undefined ? `calls ${operation}` : why.reason;
    const content = callContent(reason, callOf(defined, held.version, given));
    return this.#front.act(signer.place.organization, signCommand(signer, content, why.idempotencyKey));
  }

  /** The unit the transaction `transaction` started in `kind`. */
  async started(kind: string, transaction: Id): Promise<ListedUnit | null> {
    const units = await this.#front.unitsOf((await this.#signer()).signer, kind);
    const found = units.units.find((each) => each.transaction === transaction);
    return found === undefined ? null : { unit: found.unit, version: found.version, transaction: found.transaction, facts: [] };
  }

  /** The units of `kind`, each with the facts of `names` asked of it. */
  async list(kind: string, names: readonly string[]): Promise<readonly ListedUnit[]> {
    const { signer, project } = await this.#signer();
    const units = await this.#front.unitsOf(signer, kind);
    const listed: ListedUnit[] = [];
    for (const each of units.units) {
      const facts = names.length === 0 ? [] : (await this.#front.namedUnit(signer, project, each.unit, names)).facts;
      listed.push({ unit: each.unit, version: each.version, transaction: each.transaction, facts });
    }
    return listed;
  }

  /** One page of the units of `kind` held to `query`, each with the facts of `names` asked of it. */
  async listQuery(kind: string, names: readonly string[], query: Query): Promise<ListedPage> {
    const { signer, project } = await this.#signer();
    const page = pageOf(await this.#front.unitsQueried(signer, kind, queryText(project, kind, query, this.#defined)));
    const units: ListedUnit[] = [];
    for (const each of page.units) {
      const facts = names.length === 0 ? [] : (await this.#front.namedUnit(signer, project, each.unit, names)).facts;
      units.push({ unit: each.unit, version: each.version, transaction: each.transaction, facts });
    }
    return { units, next: page.next };
  }

  /** The unit `unit` read by the fact names `names`. */
  async get(unit: Id, names: readonly string[]): Promise<NamedUnit> {
    const { signer, project } = await this.#signer();
    return this.#front.namedUnit(signer, project, unit, names);
  }

  /** The definitions the client types values by, when it holds them. */
  definitions(): Defined | null {
    return this.#defined;
  }

  /**
   * Moves the definitions to the environment the key is of: the reconciliation loop. Each call posts the file and the acts signed so far; the
   * answer's next steps are signed here and posted again, until the wall holds the file's version of every kind (`done`), the engine refuses a
   * move (`refused`, with every unit that breaks it named), the waiting for the sealer runs out (`timed_out`), or the calls are used up. While kinds
   * wait for the sealer, the same file and acts are posted again every `intervalMs`, at most ceil(timeoutMs / intervalMs) times.
   */
  async deploy(definitions: string, target: Target, wait: DeployWait = {}): Promise<DeployOutcome> {
    const { intervalMs = 1000, timeoutMs = 60000, onProgress } = wait;
    const waitCalls = Math.ceil(Math.round((timeoutMs / intervalMs) * 1e9) / 1e9);
    const placed = await this.#placement();
    if (target !== placed.place.environment) {
      throw new KeyIsOfAnotherEnvironment(target, placed.place.environment);
    }
    if (placed.environment === null) {
      throw new EnvironmentWallNotFounded(placed.place.environment);
    }
    const project = placed.place.project.wall;
    const wall = placed.environment.place.organization;
    const [projectSigner, wallSigner] = [placed.project, placed.environment];
    const applied: AppliedAct[] = [];
    let acts: readonly DeployActBody[] = [];
    let defined: Defined | null = null;
    let call = 0;
    let moving = 0;
    let waiting = 0;
    let told = false;
    while (moving < DEPLOY_CALLS) {
      call += 1;
      const body: DeployBody = {
        definitions,
        environment: target,
        wall,
        project_proof: proofBody(projectSigner.proof(deployHash(project, target))),
        wall_proof: proofBody(wallSigner.proof(deployHash(wall, target))),
        acts,
      };
      const answer = await this.#front.deploy(project, body);
      applied.push(...answer.applied);
      if (defined === null) {
        defined = compileDefinitions(project, definitions);
        this.#defined = defined;
      }
      switch (answer.refusal.case) {
        case "refused":
          return { case: "refused", refusal: answer.refusal, applied, calls: call };
        case "none":
          break;
      }
      if (answer.done) {
        return { case: "done", applied, calls: call };
      }
      if (answer.next.length === 0) {
        if (answer.sealing.length === 0) {
          moving += 1;
          continue;
        }
        waiting += 1;
        if (!told) {
          told = true;
          onProgress?.({ case: "sealing", kinds: answer.sealing });
        }
        if (waiting >= waitCalls) {
          return { case: "timed_out", kinds: answer.sealing, applied, calls: call };
        }
        await new Promise<void>((resolve) => setTimeout(resolve, intervalMs));
        continue;
      }
      moving += 1;
      const compiled = defined;
      acts = answer.next.map((step) => {
        const signer = signerOf(step.wall, project, projectSigner, wall, wallSigner);
        return { wall: step.wall, command: toBase64(stepCommand(step, signer, compiled).bytes) };
      });
    }
    return { case: "unfinished", applied, calls: call };
  }
}

function signerOf(on: Id, project: Id, projectSigner: Signer, wall: Id, wallSigner: Signer): Signer {
  if (on === project) {
    return projectSigner;
  }
  if (on === wall) {
    return wallSigner;
  }
  throw new StepWallForeign(on);
}

/** The reason an act is signed with, and the version a change expects the unit to still be at. */
export interface ChangeOptions extends Why {
  readonly expect?: number;
}

/** The unit has no version in the record: no version can be named as an expectation. */
export class UnitHasNoVersion extends Error {
  constructor(readonly unit: Id) {
    super(`the unit ${unit} has no version`);
    this.name = "UnitHasNoVersion";
  }
}

/** One kind's units, by the names of its facts. */
export class KindClient {
  constructor(private readonly db: Sreg, readonly name: string) {}

  /** Starts a unit of the kind stating `facts` by name; its id is read back from the kind's units by the transaction that made it. */
  async start(facts: { readonly [name: string]: FactInput }, why: Why = {}): Promise<StartedUnit> {
    const reason = why.reason === undefined ? `starts a ${this.name}` : why.reason;
    const applied = await this.db.write(startBody(reason, this.name, facts, this.db.definitions()), why.idempotencyKey);
    const unit = await this.db.started(this.name, applied.transaction);
    if (unit === null) {
      throw new UnitOfTransactionNotFound(this.name, applied.transaction);
    }
    return { ...applied, unit: unit.unit };
  }

  /** States `facts` of the unit by name. With `expect`, the version of the unit the caller read (`versionOf`): the engine refuses the act JG1390, writing nothing, when the unit has moved past it. */
  async change(unit: Id, facts: { readonly [name: string]: FactInput }, why: ChangeOptions = {}): Promise<Applied> {
    const reason = why.reason === undefined ? `changes a ${this.name}` : why.reason;
    return this.db.write(changeBody(reason, unit, facts, this.db.definitions(), why.expect === undefined ? null : why.expect), why.idempotencyKey);
  }

  /** The latest version of the unit now, to name as `expect` in a change. */
  async versionOf(unit: Id): Promise<number> {
    const read = await this.db.get(unit, []);
    let most: number | null = null;
    for (const each of read.versions) {
      if (most === null || each.version > most) {
        most = each.version;
      }
    }
    if (most === null) {
      throw new UnitHasNoVersion(unit);
    }
    return most;
  }

  /** The kind's units, each with the facts of `facts` asked of it (none asked: the units only). */
  list(asked?: { readonly facts?: readonly string[] }): Promise<readonly ListedUnit[]>;
  /** One page of the kind's units held to `where`, in the `order`, `limit` at a time from `after`; each typed by its fact's declared type. */
  list(asked: Query & { readonly facts?: readonly string[] }): Promise<ListedPage>;
  async list(asked: Query & { readonly facts?: readonly string[] } = {}): Promise<readonly ListedUnit[] | ListedPage> {
    const names = asked.facts === undefined ? [] : asked.facts;
    if (asked.where === undefined && asked.order === undefined && asked.limit === undefined && asked.after === undefined) {
      return this.db.list(this.name, names);
    }
    return this.db.listQuery(this.name, names, asked);
  }

  /** One unit with the facts of `names` and every version. With no names, the facts the definitions the client holds list for the kind. */
  async get(unit: Id, names?: readonly string[]): Promise<NamedUnit> {
    if (names !== undefined) {
      return this.db.get(unit, names);
    }
    const defined = this.db.definitions();
    const kind = defined === null ? null : kindOf(defined, this.name);
    if (kind === null) {
      throw new FactNamesNeeded(this.name);
    }
    return this.db.get(
      unit,
      kind.facts.map((each) => each.name),
    );
  }
}

/** The act that started a unit was applied and no unit of the kind carries its transaction: the record is not as the front answered. */
export class UnitOfTransactionNotFound extends Error {
  constructor(readonly kind: string, readonly transaction: Id) {
    super(`the act ${transaction} was applied but no unit of ${kind} was started by it`);
    this.name = "UnitOfTransactionNotFound";
  }
}

/** The client of the front at `options.url`, signing with `options.secretKey`. */
export function sreg(options: SregOptions): Sreg {
  const key = typeof options.secretKey === "string" ? SecretKey.parse(options.secretKey) : options.secretKey;
  const defined = options.definitions === undefined ? null : compileDefinitions(key.wall, options.definitions);
  return new Sreg(new Front(options.url, options.coldStartMs), key, defined);
}
