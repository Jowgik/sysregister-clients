// Definitions written in the developer's language (ADR 0005 section 5; founder, 2026-11-25: "JSON wire, SDKs generated from the contract, typed
// app clients generated from each developer's kinds"; 2026-11-27: "a developer develops app using his language ... defines the tables and link
// with BE. need change in tables? one migration. done."). A kind is a value of this file: its facts are typed, and the one JSON text the front's
// parser reads (crates/front/src/definitions.rs) is made from them, byte for byte the same text for the same kinds (and the same text the Python
// SDK makes, sdk/python/src/jowgik/define.py). The typed client over these kinds is typed.ts.
//
//   const Note = kind("Note", {
//     atom: "entity",
//     access: "open",
//     state: { fact: "status", first: "draft", steps: [["draft", "published"]] },
//     facts: { status: text({ required: true, longest: 20, only: ["draft", "published"] }), price: amount({ least: 0, most: 100000000 }) },
//   });
//   const definitions = defineKinds([Note]);
//   await db.deploy(definitions.text, "sandbox");
//
// What the types hold: a fact name the kind does not have, a value of another type than the fact's, a required fact left out, a state that
// is not a text fact of the kind, a first state or a step the state fact's `only` does not list. What stays for the front: a fact's name
// malformed, a name two kinds give different limits, and every limit the engine's declaration unit refuses (the front's refusal, with its line).

/** A whole number a limit takes: a JavaScript number that is a whole number below 2^53, or a bigint. */
export type Whole = number | bigint;

/** A limit that cannot be written as the whole number the file holds. */
export class LimitNotWritable extends Error {
  constructor(readonly field: string, why: string) {
    super(`the limit ${field} cannot be written: ${why}`);
    this.name = "LimitNotWritable";
  }
}

/** The types of a fact, as the file writes them. */
export type FactType = "time" | "amount" | "yes_no" | "text" | "bytes" | "number" | "decimal";

/** A class of characters a text admits. */
export type TextWord = "digit" | "letter" | "space" | "punctuation";

/** The classes in the one order the file is written in, so the same limits are the same bytes whatever order they were given in. */
const CLASS_ORDER: readonly TextWord[] = ["digit", "letter", "space", "punctuation"];

/** The value of a fact as a call carries it. */
export type Given = Whole | string | boolean | Uint8Array;

/** What a fact of every type states about itself. */
export interface Common<R extends boolean> {
  /** A start must state the fact (true), or may leave it out (false, the default). */
  readonly required?: R;
  /** The fact is personal data (default false). */
  readonly sensitive?: boolean;
}

function whole(field: string, given: Whole): string {
  if (typeof given === "bigint") {
    return given.toString();
  }
  if (!Number.isSafeInteger(given)) {
    throw new LimitNotWritable(field, "a number is a whole number below 2^53; give a bigint for a larger one");
  }
  return String(given);
}

/** What every fact is to a kind: its type, whether a start must state it, whether it is personal data, and its text in the file. */
export interface AnyFact {
  /** Types only: the value a start gives; never set, never read. */
  readonly value: Given;
  readonly type: FactType;
  readonly required: boolean;
  readonly sensitive: boolean;
  /** The fact `name` as the file writes it. */
  json(name: string): string;
}

/**
 * One fact: its type name `T`, the value `V` a start gives for it, and whether it is required `R`. `value` and `needs` exist only for the types:
 * they are never set and never read.
 */
export class Fact<T extends FactType, V extends Given, R extends boolean> implements AnyFact {
  declare readonly value: V;
  declare readonly needs: R;

  constructor(readonly type: T, readonly required: boolean, readonly sensitive: boolean, private readonly limits: (fact: string) => string) {}

  json(name: string): string {
    return `{"name":${JSON.stringify(name)},"sensitive":${this.sensitive},"required":${this.required},"limits":${this.limits(name)}}`;
  }
}

function needed(common: Common<boolean>): boolean {
  return common.required === undefined ? false : common.required;
}

function personal(common: Common<boolean>): boolean {
  return common.sensitive === undefined ? false : common.sensitive;
}

function or(given: Whole | undefined, otherwise: Whole): Whole {
  return given === undefined ? otherwise : given;
}

/** A time, in microseconds since 1970, between `earliest` and `latest`. A start gives a bigint or a number. */
export function time<const R extends boolean = false>(options: Common<R> & { readonly earliest: Whole; readonly latest: Whole }): Fact<"time", Whole, R> {
  return new Fact("time", needed(options), personal(options), (name) => `{"type":"time","earliest":${whole(`${name}.earliest`, options.earliest)},"latest":${whole(`${name}.latest`, options.latest)}}`);
}

/** An amount in minor units (cents, paisa), between `least` and `most`. */
export function amount<const R extends boolean = false>(options: Common<R> & { readonly least: Whole; readonly most: Whole }): Fact<"amount", Whole, R> {
  return new Fact("amount", needed(options), personal(options), (name) => `{"type":"amount","least":${whole(`${name}.least`, options.least)},"most":${whole(`${name}.most`, options.most)}}`);
}

/** The first and the last of the span over no (0) and yes (1) that `allowed` names. */
function spanOf(allowed: "yes" | "no" | "either"): string {
  switch (allowed) {
    case "no":
      return '"low":0,"high":0';
    case "yes":
      return '"low":1,"high":1';
    case "either":
      return '"low":0,"high":1';
  }
}

/** A yes or no: `allowed` says which a start may state (default either). */
export function yesNo<const R extends boolean = false>(options: Common<R> & { readonly allowed?: "yes" | "no" | "either" } = {}): Fact<"yes_no", boolean, R> {
  const allowed = options.allowed === undefined ? "either" : options.allowed;
  return new Fact("yes_no", needed(options), personal(options), () => `{"type":"yes_no",${spanOf(allowed)}}`);
}

/**
 * A text of `shortest` (default 0) to `longest` characters of the classes `format` (default every class), any value or, with `only`, one of
 * the values listed; a start then gives exactly those values.
 */
export function text<const O extends readonly string[] = readonly string[], const R extends boolean = false>(
  options: Common<R> & { readonly shortest?: Whole; readonly longest: Whole; readonly format?: readonly TextWord[]; readonly only?: O },
): Fact<"text", O[number], R> {
  return new Fact("text", needed(options), personal(options), (name) => {
    const given = options.format === undefined ? CLASS_ORDER : options.format;
    const format = CLASS_ORDER.filter((word) => given.includes(word));
    const choices = options.only === undefined ? '"any"' : `{"only":${JSON.stringify(options.only)}}`;
    return `{"type":"text","shortest":${whole(`${name}.shortest`, or(options.shortest, 0))},"longest":${whole(`${name}.longest`, options.longest)},"format":${JSON.stringify(format)},"choices":${choices}}`;
  });
}

/** Bytes of `shortest` (default 0) to `longest` bytes. */
export function bytes<const R extends boolean = false>(options: Common<R> & { readonly shortest?: Whole; readonly longest: Whole }): Fact<"bytes", Uint8Array, R> {
  return new Fact("bytes", needed(options), personal(options), (name) => `{"type":"bytes","shortest":${whole(`${name}.shortest`, or(options.shortest, 0))},"longest":${whole(`${name}.longest`, options.longest)}}`);
}

/** A whole number between `least` and `most`. */
export function number<const R extends boolean = false>(options: Common<R> & { readonly least: Whole; readonly most: Whole }): Fact<"number", Whole, R> {
  return new Fact("number", needed(options), personal(options), (name) => `{"type":"number","least":${whole(`${name}.least`, options.least)},"most":${whole(`${name}.most`, options.most)}}`);
}

/** A decimal of `scale` digits after the point, between `least` and `most` whole units at that scale (1.50 at scale 2 is 150). A start gives its text, such as "12.50". */
export function decimal<const R extends boolean = false>(
  options: Common<R> & { readonly scale: Whole; readonly least: Whole; readonly most: Whole },
): Fact<"decimal", string, R> {
  return new Fact(
    "decimal",
    needed(options),
    personal(options),
    (name) => `{"type":"decimal","scale":${whole(`${name}.scale`, options.scale)},"least":${whole(`${name}.least`, options.least)},"most":${whole(`${name}.most`, options.most)}}`,
  );
}

/** The fact builders under one name, as the package exports them (`time`, `amount` and `decimal` are the by-name values' names already): `fact.text(...)`. */
export const fact = { time, amount, yesNo, text, bytes, number, decimal } as const;

/** A kind's facts by name. */
export type Facts = { readonly [name: string]: AnyFact };

/** The value a start gives for a fact. */
export type ValueOf<A extends AnyFact> = A["value"];

/** The names of the facts of `F` that are text, the one type a state is held in. */
export type TextKeys<F extends Facts> = { [K in keyof F & string]: F[K] extends { readonly type: "text" } ? K : never }[keyof F & string];

/** The atoms the file builds. */
export type Atom = "entity" | "agent";

/** Whether a primitive act may change a kind's units (open), or only an operation may (closed). */
export type Access = "open" | "closed";

/** What a developer writes for a kind. */
export interface KindSpec<F extends Facts, K extends string> {
  readonly atom: Atom;
  readonly access: Access;
  /** The state: the text fact that holds it, the state a unit starts in, and the steps (from, to) a unit may take. */
  readonly state: {
    readonly fact: K & TextKeys<F>;
    readonly first: ValueOf<F[K]>;
    readonly steps: readonly (readonly [ValueOf<F[K]>, ValueOf<F[K]>])[];
  };
  readonly facts: F;
}

/** A kind: its name, its facts typed, and the JSON the front reads. */
export class Kind<N extends string, F extends Facts> {
  constructor(
    readonly name: N,
    readonly atom: Atom,
    readonly access: Access,
    readonly stateFact: string,
    readonly first: string,
    readonly steps: readonly (readonly [string, string])[],
    readonly facts: F,
  ) {}

  /** The kind as the file writes it, in the file's order of parts. */
  json(): string {
    const steps = this.steps.map(([from, to]) => `{"from":${JSON.stringify(from)},"to":${JSON.stringify(to)}}`).join(",");
    const facts = Object.entries(this.facts)
      .map(([name, fact]) => fact.json(name))
      .join(",");
    return `{"name":${JSON.stringify(this.name)},"atom":"${this.atom}","access":"${this.access}","state":${JSON.stringify(this.stateFact)},"first":${JSON.stringify(this.first)},"steps":[${steps}],"facts":[${facts}]}`;
  }
}

/** A kind of any name and facts. */
export type AnyKind = Kind<string, Facts>;

/** The kind `name` with the facts and the state `spec` gives. */
export function kind<const N extends string, F extends Facts, const K extends string>(name: N, spec: KindSpec<F, K>): Kind<N, F> {
  const steps = spec.state.steps.map(([from, to]) => [String(from), String(to)] as const);
  return new Kind(name, spec.atom, spec.access, spec.state.fact, String(spec.state.first), steps, spec.facts);
}

/** The kinds of a project, with the one text of them the front reads. */
export class Definitions<Ks extends readonly AnyKind[]> {
  constructor(readonly kinds: Ks) {}

  /** The definitions file's text: the same kinds always make the same bytes. */
  get text(): string {
    return `{"kinds":[${this.kinds.map((each) => each.json()).join(",")}]}`;
  }
}

/** The definitions of the kinds, in the order given. */
export function defineKinds<const Ks extends readonly AnyKind[]>(kinds: Ks): Definitions<Ks> {
  return new Definitions(kinds);
}
