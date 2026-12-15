// An act of several parts, written by a typed builder (design.md 4.2: "One operation at any level is one act"; crates/engine/src/body.rs).
//
//   await db.acts().starting().add("Note", { status: "draft" }).add("Note", { status: "draft" }).send();
//   await db.acts().changing().add(note, { status: "published" }, 2).add(other, { status: "published" }).send();
//   await db.acts().retracting().add(note, { price: amount(500n) }).send();
//   await db.acts().joining().add(vehicle, node).add(buyer, node).send();
//   await db.acts().leaving().add(vehicle, node).send();
//   await db.acts().transferring().add({ currency: "KRW", amount: 1000n, from: source, to: alice }).send();
//
// Every part of one builder is one operation, so the whole is one act, applied whole or refused whole with the engine's code. The engine's
// one-operation rule stays: a body that starts and changes, or joins and transfers, uses two operations and is refused OperationNotOne, so the
// builders are one type each and none has a method of another's part: mixing two is a type error, not a refusal at run time. The client states
// no rule the engine decides: a part that breaks a rule is the engine's refusal of the act, with every part unwritten.

import { Applied } from "./client.js";
import { Defined } from "./definitions.js";
import { Id } from "./id.js";
import { Move } from "./money.js";
import { FactInput, namedBodyText, NamedBody, namedFacts, WrittenBody } from "./named.js";
import { emptyBody } from "./body.js";
import { Operation } from "./command.js";

/** A builder with no part: an act that does nothing is no act. */
export class ActEmpty extends Error {
  constructor(readonly what: string) {
    super(`an act of ${what} names no part: add at least one`);
    this.name = "ActEmpty";
  }
}

/** The act that started units was applied and the kind's units do not hold as many started by its transaction as the act asked. */
export class StartedUnitsMissing extends Error {
  constructor(readonly kind: string, readonly transaction: Id, readonly asked: number, readonly found: number) {
    super(`the act ${transaction} was applied and started ${found} units of ${kind} where ${asked} were asked`);
    this.name = "StartedUnitsMissing";
  }
}

/** The units one act started, in the order the parts asked, and the act that started them. */
export interface StartedUnits {
  readonly transaction: Id;
  readonly time: bigint;
  readonly units: readonly Id[];
}

/** What the builders ask of the developer's client. */
export interface ActHost {
  definitions(): Defined | null;
  write(written: WrittenBody, idempotencyKey?: string): Promise<Applied>;
  startedIn(kind: string, transaction: Id): Promise<readonly Id[]>;
  sendMoves(reason: string, moves: readonly Move[], idempotencyKey?: string): Promise<Applied>;
}

/** An act that starts units, each of a kind with its facts by name. */
export class StartAct {
  constructor(private readonly host: ActHost, readonly parts: readonly { readonly kind: string; readonly facts: { readonly [name: string]: FactInput } }[] = []) {}

  /** The act with one more unit of `kind` started stating `facts`. */
  add(kind: string, facts: { readonly [name: string]: FactInput }): StartAct {
    return new StartAct(this.host, [...this.parts, { kind, facts }]);
  }

  /** Sends the act; its units are read back from the kinds' units by the transaction that made them, in the order the parts asked. */
  async send(reason?: string, idempotencyKey?: string): Promise<StartedUnits> {
    if (this.parts.length === 0) {
      throw new ActEmpty("starts");
    }
    const defined = this.host.definitions();
    const body: NamedBody = {
      ...emptyBody(reason === undefined ? `starts ${this.parts.length} units` : reason),
      starts: this.parts.map((each) => ({ kind: each.kind, facts: namedFacts(each.facts, defined) })),
      changes: [],
    };
    const applied = await this.host.write({ text: namedBodyText(body), operation: Operation.Start }, idempotencyKey);
    const found = new Map<string, readonly Id[]>();
    const taken = new Map<string, number>();
    const units: Id[] = [];
    for (const part of this.parts) {
      let held = found.get(part.kind);
      if (held === undefined) {
        held = await this.host.startedIn(part.kind, applied.transaction);
        found.set(part.kind, held);
        taken.set(part.kind, 0);
      }
      const asked = this.parts.filter((each) => each.kind === part.kind).length;
      if (held.length !== asked) {
        throw new StartedUnitsMissing(part.kind, applied.transaction, asked, held.length);
      }
      const at = taken.get(part.kind);
      if (at === undefined || held[at] === undefined) {
        throw new StartedUnitsMissing(part.kind, applied.transaction, asked, held.length);
      }
      units.push(held[at]);
      taken.set(part.kind, at + 1);
    }
    return { transaction: applied.transaction, time: applied.time, units };
  }
}

/** An act that states facts of existing units, each change with the version of the unit it read when it names one. */
export class ChangeAct {
  constructor(
    private readonly host: ActHost,
    readonly parts: readonly { readonly unit: Id; readonly facts: { readonly [name: string]: FactInput }; readonly expect: number | null }[] = [],
  ) {}

  /** The act with one more unit stating `facts`; `expect` is the version of the unit the caller read. */
  add(unit: Id, facts: { readonly [name: string]: FactInput }, expect: number | null = null): ChangeAct {
    return new ChangeAct(this.host, [...this.parts, { unit, facts, expect }]);
  }

  /** Sends the act: every change applied, or the engine's refusal of the whole. */
  async send(reason?: string, idempotencyKey?: string): Promise<Applied> {
    if (this.parts.length === 0) {
      throw new ActEmpty("changes");
    }
    const defined = this.host.definitions();
    const reads: { readonly unit: Id; readonly version: number }[] = [];
    for (const each of this.parts) {
      if (each.expect !== null) {
        reads.push({ unit: each.unit, version: each.expect });
      }
    }
    const body: NamedBody = {
      ...emptyBody(reason === undefined ? `changes ${this.parts.length} units` : reason),
      starts: [],
      changes: this.parts.map((each) => ({ target: { unit: each.unit }, facts: namedFacts(each.facts, defined) })),
      reads,
    };
    return this.host.write({ text: namedBodyText(body), operation: Operation.State }, idempotencyKey);
  }
}

/** An act that takes facts back: each names the value it takes back, and takes back the value the unit holds only when they are equal. */
export class RetractAct {
  constructor(private readonly host: ActHost, readonly parts: readonly { readonly unit: Id; readonly facts: { readonly [name: string]: FactInput } }[] = []) {}

  /** The act with one more unit taking back `facts`, each by name with the value taken back. */
  add(unit: Id, facts: { readonly [name: string]: FactInput }): RetractAct {
    return new RetractAct(this.host, [...this.parts, { unit, facts }]);
  }

  /** Sends the act: every fact taken back, or the engine's refusal of the whole. */
  async send(reason?: string, idempotencyKey?: string): Promise<Applied> {
    if (this.parts.length === 0) {
      throw new ActEmpty("retracts");
    }
    const defined = this.host.definitions();
    const body: NamedBody = {
      ...emptyBody(reason === undefined ? `takes back facts of ${this.parts.length} units` : reason),
      starts: [],
      changes: this.parts.map((each) => ({ target: { unit: each.unit }, facts: namedFacts(each.facts, defined, "retract") })),
    };
    return this.host.write({ text: namedBodyText(body), operation: Operation.Retract }, idempotencyKey);
  }
}

/** An act that joins units to nodes. */
export class JoinAct {
  constructor(private readonly host: ActHost, readonly parts: readonly { readonly member: Id; readonly node: Id }[] = []) {}

  /** The act with `member` also joining `node`. */
  add(member: Id, node: Id): JoinAct {
    return new JoinAct(this.host, [...this.parts, { member, node }]);
  }

  /** Sends the act: every join applied, or the engine's refusal of the whole. */
  async send(reason?: string, idempotencyKey?: string): Promise<Applied> {
    if (this.parts.length === 0) {
      throw new ActEmpty("joins");
    }
    const body: NamedBody = {
      ...emptyBody(reason === undefined ? `joins ${this.parts.length} members` : reason),
      joins: this.parts.map((each) => ({ member: { unit: each.member }, node: each.node })),
      starts: [],
      changes: [],
    };
    return this.host.write({ text: namedBodyText(body), operation: Operation.Join }, idempotencyKey);
  }
}

/** An act that takes units out of nodes. */
export class LeaveAct {
  constructor(private readonly host: ActHost, readonly parts: readonly { readonly member: Id; readonly node: Id }[] = []) {}

  /** The act with `member` also leaving `node`. */
  add(member: Id, node: Id): LeaveAct {
    return new LeaveAct(this.host, [...this.parts, { member, node }]);
  }

  /** Sends the act: every leave applied, or the engine's refusal of the whole. */
  async send(reason?: string, idempotencyKey?: string): Promise<Applied> {
    if (this.parts.length === 0) {
      throw new ActEmpty("leaves");
    }
    const body: NamedBody = {
      ...emptyBody(reason === undefined ? `takes ${this.parts.length} members out` : reason),
      leaves: this.parts.map((each) => ({ member: { unit: each.member }, node: each.node })),
      starts: [],
      changes: [],
    };
    return this.host.write({ text: namedBodyText(body), operation: Operation.Leave }, idempotencyKey);
  }
}

/** An act that moves value, each move an amount in a currency from one account to another. */
export class TransferAct {
  constructor(private readonly host: ActHost, readonly parts: readonly Move[] = []) {}

  /** The act with one more move. */
  add(move: Move): TransferAct {
    return new TransferAct(this.host, [...this.parts, move]);
  }

  /** Sends the act as a signed command (a body cannot carry a move, JG414): every move applied, or the engine's refusal of the whole. */
  async send(reason?: string, idempotencyKey?: string): Promise<Applied> {
    if (this.parts.length === 0) {
      throw new ActEmpty("transfers");
    }
    const said = reason === undefined ? `moves value in ${this.parts.length} move${this.parts.length === 1 ? "" : "s"}` : reason;
    return this.host.sendMoves(said, this.parts, idempotencyKey);
  }
}

/** The builders of an environment's acts: one method for each operation an act may hold. */
export class Acts {
  constructor(private readonly host: ActHost) {}

  starting(): StartAct {
    return new StartAct(this.host);
  }

  changing(): ChangeAct {
    return new ChangeAct(this.host);
  }

  retracting(): RetractAct {
    return new RetractAct(this.host);
  }

  joining(): JoinAct {
    return new JoinAct(this.host);
  }

  leaving(): LeaveAct {
    return new LeaveAct(this.host);
  }

  transferring(): TransferAct {
    return new TransferAct(this.host);
  }
}
