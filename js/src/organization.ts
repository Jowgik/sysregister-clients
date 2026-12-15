// What a developer does on an organization, one call one act (ADR 0005 section 5; design.md 4.1: "Unit operations are the primitives: start,
// state or retract a fact, join, leave. Value moves only by transfers."). Each call builds one command that uses exactly one unit
// primitive, signs it over its hash and posts it; the engine's answer is the call's answer, an applied act or a `SregRefusal`.
// A call takes the reason of its act: the transaction's reason is the developer's, never made up here.

import { Applied, Front, TransactionOutcome, Replay } from "./client.js";
import { HeldFact, UnitFacts } from "./reads.js";
import { Signer } from "./claim.js";
import { emptyContent, Sides, signCommand } from "./command.js";
import { FactDeclaration } from "./declaration.js";
import { FactAsk, FactValue, Stance, value } from "./fact.js";
import { Id, issueId } from "./id.js";
import { KeyFile } from "./keyfile.js";

/** A kind of units at one version, as the developer declared it: the name, the version, the two sides its units start with and the attribute it states a unit's state by. */
export interface KindRef {
  readonly name: string;
  readonly version: bigint;
  readonly sides: Sides;
  readonly stateAttribute: Id;
}

/** The sides of a unit that holds no value: it may neither owe nor hold. */
export const closed: Sides = { owe: false, hold: false };

export interface Started extends Applied {
  readonly unit: Id;
}

export interface Declared extends Applied {
  readonly measure: Id;
}

/** A developer's side of one organization: the front, and the key that signs for the organization. */
export class Organization {
  readonly #signer: Signer;

  constructor(readonly front: Front, signer: Signer) {
    this.#signer = signer;
  }

  /** The organization the key is placed on, from a key file. */
  static of(front: Front, file: KeyFile, organization: Id): Organization {
    return new Organization(front, new Signer(file.key, file.placeOn(organization)));
  }

  get id(): Id {
    return this.#signer.place.organization;
  }

  /** Start a unit of `kind`, stating `state` as its first state and then `facts`. */
  async start(args: { readonly kind: KindRef; readonly state: string; readonly facts?: readonly FactAsk[]; readonly reason: string }): Promise<Started> {
    const unit = issueId();
    const stated: FactAsk = { attribute: args.kind.stateAttribute, value: value.text(args.state), stance: "assert" };
    const facts = args.facts === undefined ? [stated] : [stated, ...args.facts];
    const content = { ...emptyContent(args.reason), starts: [{ unit, sides: args.kind.sides, kind: { name: args.kind.name, version: args.kind.version }, stateAttribute: args.kind.stateAttribute, facts }] };
    const applied = await this.front.act(this.id, signCommand(this.#signer, content));
    return { ...applied, unit };
  }

  /** State (or take back, with `stance` "retract") one fact of a unit. */
  async state(args: { readonly unit: Id; readonly attribute: Id; readonly value: FactValue; readonly stance: Stance; readonly reason: string }): Promise<Applied> {
    const content = { ...emptyContent(args.reason), changes: [{ unit: args.unit, facts: [{ attribute: args.attribute, value: args.value, stance: args.stance }] }] };
    return this.front.act(this.id, signCommand(this.#signer, content));
  }

  /** Transfer `amount` minor units of `measure` from one unit to another. */
  async transfer(args: { readonly measure: Id; readonly from: Id; readonly to: Id; readonly amount: bigint; readonly reason: string }): Promise<Applied> {
    const content = { ...emptyContent(args.reason), transfers: [{ measure: args.measure, amount: args.amount, from: args.from, to: args.to }] };
    return this.front.act(this.id, signCommand(this.#signer, content));
  }

  /** Declare a fact a unit may state: its attribute, its type and its limits. */
  async declareFact(args: { readonly declaration: FactDeclaration; readonly reason: string }): Promise<Applied> {
    const content = { ...emptyContent(args.reason), declarations: [{ case: "fact" as const, declaration: args.declaration }] };
    return this.front.act(this.id, signCommand(this.#signer, content));
  }

  /** Declare a measure units may hold value in. */
  async declareMeasure(args: { readonly reason: string }): Promise<Declared> {
    const measure = issueId();
    const content = { ...emptyContent(args.reason), declarations: [{ case: "measure" as const, measure }] };
    const applied = await this.front.act(this.id, signCommand(this.#signer, content));
    return { ...applied, measure };
  }

  /**
   * Begin the key of `added` on this organization, for the same origin and agent, and place the key file on the organization: written to its file by
   * the caller (`added.write(path, "again")`).
   */
  async beginKey(args: { readonly added: KeyFile; readonly reason: string }): Promise<Applied> {
    const place = this.#signer.place;
    const content = { ...emptyContent(args.reason), keyings: [{ case: "begin" as const, origin: place.origin, id: args.added.id, agent: place.agent, publicBytes: args.added.key.publicBytes }] };
    const applied = await this.front.act(this.id, signCommand(this.#signer, content));
    args.added.place({ ...place, keyId: args.added.id });
    return applied;
  }

  /** End the key `ended`: refused at once afterwards. */
  async endKey(args: { readonly ended: Id; readonly reason: string }): Promise<Applied> {
    const content = { ...emptyContent(args.reason), keyings: [{ case: "end" as const, key: args.ended }] };
    return this.front.act(this.id, signCommand(this.#signer, content));
  }

  /** The facts a unit holds now, each with its stance and the transaction that stated it: a retraction is a line of its own. */
  async read(unit: Id): Promise<UnitFacts> {
    return this.front.readFacts(this.#signer, unit);
  }

  /** The current fact of `attribute` a unit states, or that it states none. */
  async current(unit: Id, attribute: Id): Promise<HeldFact | null> {
    const held = await this.read(unit);
    const lines = held.facts.filter((each) => each.attribute === attribute);
    const last = lines[lines.length - 1];
    return last === undefined || last.stance === "retract" ? null : last;
  }

  /** The outcome of a transaction as the record holds it. */
  async outcome(transaction: Id): Promise<TransactionOutcome> {
    return this.front.outcome(this.#signer, transaction);
  }

  /** Every stored act of the organization run again, each difference named. */
  async replay(): Promise<Replay> {
    return this.front.replay(this.#signer);
  }
}
