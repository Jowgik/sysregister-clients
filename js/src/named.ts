// Units written and read by kind and fact names (crates/front/src/byname.rs; ADR 0005 section 5). A developer writes `{ status: "draft", price:
// 500 }`; the engine states facts by attribute ids. The front turns a body written with names into the body the engine reads
// (`POST /v1/walls/{wall}/acts/named`), and the developer signs the text it answers, so the front holds no secret and signs nothing. This file
// writes the body the developer's call stands for, reads the front's translation and checks its hash, and reads a unit's answer by name.

import { bodyHash, DeveloperBody, emptyBody } from "./body.js";
import { Operation } from "./command.js";
import { declarationOf, Defined } from "./definitions.js";
import { FactValue, Stance, decodeValue, stanceOf } from "./fact.js";
import { equal, fromBase64 } from "./octets.js";
import { Id, parseId } from "./id.js";
import { Fields } from "./json.js";
import { attributeOf } from "./names.js";

/** A fact value the developer names the type of: a plain text, yes or no, whole number or bytes needs no wrapper, these three are not told by their JavaScript type. */
export type TypedInput =
  | { readonly case: "amount"; readonly minor: bigint }
  | { readonly case: "time"; readonly micros: bigint }
  | { readonly case: "decimal"; readonly text: string };

/** An amount in minor units (cents, paisa). */
export function amount(minor: bigint | number): TypedInput {
  return { case: "amount", minor: BigInt(minor) };
}

/** A time in microseconds since 1970. */
export function time(micros: bigint | number): TypedInput {
  return { case: "time", micros: BigInt(micros) };
}

/** A decimal as its text, such as "12.50". */
export function decimal(text: string): TypedInput {
  return { case: "decimal", text };
}

/** What a developer gives for a fact: a text, a yes or no, a whole number, bytes, or a value they named the type of. */
export type FactInput = string | boolean | number | bigint | Uint8Array | TypedInput;

/** A value's type as the body writes it. */
type BodyValueNamed =
  | { readonly type: "time" | "amount" | "number"; readonly value: bigint }
  | { readonly type: "yes_no"; readonly value: boolean }
  | { readonly type: "text" | "decimal"; readonly value: string }
  | { readonly type: "bytes"; readonly value: readonly number[] };

/** A value is given for a fact in a type other than the one the definitions declare the fact as. */
export class FactValueMismatch extends Error {
  constructor(readonly fact: string, readonly declared: string, readonly given: string) {
    super(`the fact ${fact} is declared as ${declared} in the definitions, and ${given} was given`);
    this.name = "FactValueMismatch";
  }
}

/** A value the body cannot hold: a whole number beyond what a JavaScript number holds exactly. */
export class FactValueUnwritable extends Error {
  constructor(readonly fact: string, why: string) {
    super(`the value of the fact ${fact} cannot be written: ${why}`);
    this.name = "FactValueUnwritable";
  }
}

function wholeOf(fact: string, given: number | bigint): bigint {
  if (typeof given === "bigint") {
    return given;
  }
  if (!Number.isSafeInteger(given)) {
    throw new FactValueUnwritable(fact, "a number is a whole number below 2^53; give a bigint for a larger one");
  }
  return BigInt(given);
}

function describe(given: FactInput): string {
  if (typeof given === "object" && !(given instanceof Uint8Array)) {
    return given.case;
  }
  return given instanceof Uint8Array ? "bytes" : typeof given;
}

/** The body's value of what the developer gave for the fact `name`: typed by the definitions when they declare the fact, by its JavaScript type otherwise. */
export function bodyValueOf(name: string, given: FactInput, declaredType: string | null): BodyValueNamed {
  if (typeof given === "object" && !(given instanceof Uint8Array)) {
    if (declaredType !== null && declaredType !== given.case) {
      throw new FactValueMismatch(name, declaredType, given.case);
    }
    switch (given.case) {
      case "amount":
        return { type: "amount", value: given.minor };
      case "time":
        return { type: "time", value: given.micros };
      case "decimal":
        return { type: "decimal", value: given.text };
    }
  }
  if (typeof given === "string") {
    if (declaredType === null || declaredType === "text") {
      return { type: "text", value: given };
    }
    if (declaredType === "decimal") {
      return { type: "decimal", value: given };
    }
    throw new FactValueMismatch(name, declaredType, "text");
  }
  if (typeof given === "boolean") {
    if (declaredType === null || declaredType === "yesNo") {
      return { type: "yes_no", value: given };
    }
    throw new FactValueMismatch(name, declaredType, "a yes or no");
  }
  if (typeof given === "number" || typeof given === "bigint") {
    const whole = wholeOf(name, given);
    switch (declaredType) {
      case null:
      case "number":
        return { type: "number", value: whole };
      case "amount":
        return { type: "amount", value: whole };
      case "time":
        return { type: "time", value: whole };
      default:
        throw new FactValueMismatch(name, declaredType, "a whole number");
    }
  }
  if (declaredType === null || declaredType === "bytes") {
    return { type: "bytes", value: [...given] };
  }
  throw new FactValueMismatch(name, declaredType, describe(given));
}

/** One fact of a body written with a name: the front turns the name into the attribute the project's names give it. */
export interface NamedFact {
  readonly name: string;
  readonly value: BodyValueNamed;
  readonly stance: "assert" | "retract";
}

/** The body of a start or a change as the developer writes it: every part the engine's parser lists, the facts by name, a start without its kind's version. */
export type NamedBody = Omit<DeveloperBody, "starts" | "changes"> & {
  readonly starts: readonly { readonly kind: string; readonly facts: readonly NamedFact[] }[];
  readonly changes: readonly { readonly target: { readonly unit: string }; readonly facts: readonly NamedFact[] }[];
};

/** The text a body is written as, and the one operation it calls: what the proof of the act names. */
export interface WrittenBody {
  readonly text: string;
  readonly operation: Operation;
}

function factsOf(facts: { readonly [name: string]: FactInput }, defined: Defined | null, stance: "assert" | "retract"): NamedFact[] {
  return Object.entries(facts).map(([name, given]) => {
    const declaration = defined === null ? null : declarationOf(defined, attributeOf(defined.project, name));
    const declared = declaration === null ? null : declaration.limits.type;
    return { name, value: bodyValueOf(name, given, declared), stance };
  });
}

/** The facts of a body's part by name, each value typed by the definitions when they declare the fact, each stated with `stance`. */
export function namedFacts(facts: { readonly [name: string]: FactInput }, defined: Defined | null, stance: "assert" | "retract" = "assert"): NamedFact[] {
  return factsOf(facts, defined, stance);
}

/** The JSON text a body written with names is sent as: whole numbers beyond 2^53 written exactly, as their bigint digits. */
export function namedBodyText(body: NamedBody): string {
  return print(body);
}

/** A body that starts one unit of `kind` stating `facts`; its operation is Start. */
export function startBody(reason: string, kind: string, facts: { readonly [name: string]: FactInput }, defined: Defined | null): WrittenBody {
  const body: NamedBody = { ...emptyBody(reason), starts: [{ kind, facts: factsOf(facts, defined, "assert") }], changes: [] };
  return { text: print(body), operation: Operation.Start };
}

/** A body that states `facts` of the unit `unit`; its operation is State. With `expect`, it names the version of the unit it read (JG1390 when the unit has moved past it). */
export function changeBody(reason: string, unit: Id, facts: { readonly [name: string]: FactInput }, defined: Defined | null, expect: number | null = null): WrittenBody {
  const reads = expect === null ? [] : [{ unit, version: expect }];
  const body: NamedBody = { ...emptyBody(reason), starts: [], changes: [{ target: { unit }, facts: factsOf(facts, defined, "assert") }], reads };
  return { text: print(body), operation: Operation.State };
}

/** JSON text of a value with whole numbers beyond 2^53 written exactly: a `bigint` is its digits. */
function print(value: null | boolean | number | bigint | string | object): string {
  if (typeof value === "bigint") {
    return value.toString();
  }
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((each) => print(each)).join(",")}]`;
  }
  return `{${Object.entries(value)
    .map(([name, each]) => `${JSON.stringify(name)}:${print(each)}`)
    .join(",")}}`;
}

/** The front's translation of a body written with names, read by its fields. */
export interface Translated {
  /** The body as the engine reads it: every name an attribute, every start's version stated. The exact text the act is signed over. */
  readonly body: string;
  readonly hash: Uint8Array;
}

/** The front's translated body does not hash to the hash it answered: the text is not what the front said it was, and it is not signed. */
export class TranslationHashWrong extends Error {
  constructor() {
    super("the front's translated body does not hash to the hash it answered; the act is not signed");
    this.name = "TranslationHashWrong";
  }
}

/** The answer of `POST /v1/walls/{wall}/acts/named`, its hash checked against its text here. */
export function translatedOf(fields: Fields): Translated {
  const body = fields.text("body");
  const hash = fromBase64(fields.text("hash"));
  if (!equal(hash, bodyHash(body))) {
    throw new TranslationHashWrong();
  }
  return { body, hash };
}

/** A fact asked of a unit by its name: the unit states it now (its value and the transaction that stated it), or it states none. */
export type NamedFactState =
  | { readonly case: "stated"; readonly name: string; readonly value: FactValue; readonly transaction: Id }
  | { readonly case: "unstated"; readonly name: string };

/** One fact a version of the unit states or takes back, by the name it was asked as. */
export interface NamedVersionFact {
  readonly name: string;
  readonly value: FactValue;
  readonly stance: Stance;
  readonly line: number;
}

/** One version of the unit: its number, the transaction that made it, its time in microseconds and the asked facts it states. */
export interface NamedVersion {
  readonly version: number;
  readonly transaction: Id;
  readonly time: bigint;
  readonly facts: readonly NamedVersionFact[];
}

/** A unit read by fact names: its kind and the kind's version, each name asked and every version of the unit. */
export interface NamedUnit {
  readonly unit: Id;
  readonly kind: string;
  readonly kindVersion: number;
  readonly facts: readonly NamedFactState[];
  readonly versions: readonly NamedVersion[];
}

function namedFactOf(fields: Fields): NamedFactState {
  const name = fields.text("name");
  if (!fields.boolean("stated")) {
    return { case: "unstated", name };
  }
  return { case: "stated", name, value: decodeValue(fields.number("value_type"), fromBase64(fields.text("value"))), transaction: parseId(fields.text("transaction")) };
}

/** The answer of `POST /v1/walls/{wall}/units/{unit}/named`, read by its fields. */
export function namedUnitOf(fields: Fields): NamedUnit {
  return {
    unit: parseId(fields.text("unit")),
    kind: fields.text("kind"),
    kindVersion: fields.number("kind_version"),
    facts: fields.list("facts").map((each) => namedFactOf(each)),
    versions: fields.list("versions").map((each) => ({
      version: each.number("version"),
      transaction: parseId(each.text("transaction")),
      time: BigInt(each.number("time")),
      facts: each.list("facts").map((fact) => ({
        name: fact.text("name"),
        value: decodeValue(fact.number("value_type"), fromBase64(fact.text("value"))),
        stance: stanceOf(fact.number("stance")),
        line: fact.number("line"),
      })),
    })),
  };
}

/** No fact names were given for a read and the definitions the client holds name no such kind, so none are known to ask. */
export class FactNamesNeeded extends Error {
  constructor(readonly kind: string) {
    super(`no fact names were given and the definitions the client holds name no kind ${kind}: give the names to read`);
    this.name = "FactNamesNeeded";
  }
}
