// The typed client over a developer's kinds (define.ts; ADR 0005 section 5; founder, 2026-11-25: "typed app clients generated from each
// developer's kinds"). It is the by-name client (`db.kind(name)`, jowgik.ts) with each call typed by the kind's facts: a fact name the kind
// does not have, a value of another type than the fact's, or a required fact left out of a start does not compile. It calls the by-name client
// and nothing else, so the front, the signing and the refusals are the ones of `db.kind(name)`.
//
//   const app = typed(db);
//   const note = await app.kind(Note).start({ status: "draft", price: 500n });
//   await app.kind(Note).change(note.unit, { status: "published" });
//   const notes = await app.kind(Note).list({ facts: ["status", "price"] });

import { Applied } from "./client.js";
import { AnyFact, Facts, Given, Kind, ValueOf } from "./define.js";
import { Id } from "./id.js";
import { ListedUnit, StartedUnit, Why } from "./jowgik.js";
import { amount, decimal, FactInput, NamedUnit, time } from "./named.js";

/** A fact named in a call is not one of the kind's: a call that did not go through the types. */
export class FactNotOfKind extends Error {
  constructor(readonly kind: string, readonly fact: string) {
    super(`${fact} is not a fact of the kind ${kind}`);
    this.name = "FactNotOfKind";
  }
}

/** A value is not of the fact's type: a call that did not go through the types. */
export class FactValueNotOfType extends Error {
  constructor(readonly fact: string, readonly declared: string) {
    super(`the value of the fact ${fact} is not of its type ${declared}`);
    this.name = "FactValueNotOfType";
  }
}

type Needed<F extends Facts> = { [K in keyof F]: F[K] extends { readonly needs: true } ? K : never }[keyof F];
type Left<F extends Facts> = Exclude<keyof F, Needed<F>>;
type Flat<T> = { [K in keyof T]: T[K] };

/** The facts a start states: each required fact once, each other fact if the developer has it, each of the type the kind's definition gives it. */
export type StartFacts<F extends Facts> = Flat<{ readonly [K in Needed<F>]: ValueOf<F[K]> } & { readonly [K in Left<F>]?: ValueOf<F[K]> }>;

/** The facts a change states: some of the kind's facts, each of its type. */
export type ChangeFacts<F extends Facts> = { readonly [K in keyof F]?: ValueOf<F[K]> };

/** The value as the by-name client takes it: an amount, a time and a decimal are named by the kind's type, the rest are plain. */
function inputOf(name: string, fact: AnyFact, value: Given): FactInput {
  switch (fact.type) {
    case "amount":
      if (typeof value !== "number" && typeof value !== "bigint") {
        throw new FactValueNotOfType(name, fact.type);
      }
      return amount(value);
    case "time":
      if (typeof value !== "number" && typeof value !== "bigint") {
        throw new FactValueNotOfType(name, fact.type);
      }
      return time(value);
    case "decimal":
      return decimal(String(value));
    case "text":
    case "yes_no":
    case "bytes":
    case "number":
      return value;
  }
}

/** The calls of the by-name client of one kind (`KindClient`, jowgik.ts), which the typed client is made over. */
export interface ByNameKind {
  start(facts: { readonly [name: string]: FactInput }, why?: Why): Promise<StartedUnit>;
  change(unit: Id, facts: { readonly [name: string]: FactInput }, why?: Why): Promise<Applied>;
  list(asked?: { readonly facts?: readonly string[] }): Promise<readonly ListedUnit[]>;
  get(unit: Id, names?: readonly string[]): Promise<NamedUnit>;
}

/** The by-name client (`Sreg`, jowgik.ts): the kind named `name`. */
export interface ByName {
  kind(name: string): ByNameKind;
}

/** One kind's units, each call typed by the kind's facts. */
export class TypedKind<N extends string, F extends Facts> {
  readonly #client: ByNameKind;

  constructor(db: ByName, private readonly of: Kind<N, F>) {
    this.#client = db.kind(of.name);
  }

  #named(facts: { readonly [name: string]: Given | undefined }): { [name: string]: FactInput } {
    const named: { [name: string]: FactInput } = {};
    for (const [name, value] of Object.entries(facts)) {
      const fact = Object.hasOwn(this.of.facts, name) ? this.of.facts[name] : undefined;
      if (fact === undefined) {
        throw new FactNotOfKind(this.of.name, name);
      }
      if (value !== undefined) {
        named[name] = inputOf(name, fact, value);
      }
    }
    return named;
  }

  /** Starts a unit of the kind stating `facts`. */
  start(facts: StartFacts<F>, why: Why = {}): Promise<StartedUnit> {
    return this.#client.start(this.#named(facts), why);
  }

  /** States `facts` of the unit. */
  change(unit: Id, facts: ChangeFacts<F>, why: Why = {}): Promise<Applied> {
    return this.#client.change(unit, this.#named(facts), why);
  }

  /** The kind's units, each with the facts of `facts` asked of it. */
  list(asked: { readonly facts?: readonly (keyof F & string)[] } = {}): Promise<readonly ListedUnit[]> {
    return this.#client.list(asked);
  }

  /** One unit with the facts of `names` and every version; with no names, the facts the client's definitions list for the kind. */
  get(unit: Id, names?: readonly (keyof F & string)[]): Promise<NamedUnit> {
    return this.#client.get(unit, names);
  }
}

/** The client of a developer's environment, typed by kinds. */
export class Typed {
  constructor(private readonly db: ByName) {}

  /** The kind `of`, its calls typed by its facts. */
  kind<N extends string, F extends Facts>(of: Kind<N, F>): TypedKind<N, F> {
    return new TypedKind(this.db, of);
  }
}

/** The typed client over `db`. */
export function typed(db: ByName): Typed {
  return new Typed(db);
}
