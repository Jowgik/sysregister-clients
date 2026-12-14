// The definitions file (crates/front/src/definitions.rs; ADR 0005 section 5): one JSON text per project that holds its kinds by name, each
// with its facts by name, their type, limits, whether a start must state them and whether they are personal data. The front reads the
// file whole and judges it (its shape, its names, its limits, the kind bodies). The SDK reads from it only what it needs to sign a deploy
// step and to type a developer's values: each fact's declaration, made as the front's compile makes it (the name turned to an attribute
// by `attributeOf`, the limits as the declaration takes them), and each kind's fact names. A file the SDK cannot read in that way is refused
// here, naming the field; a file it reads and the front refuses is the front's refusal, with the front's line and field.

import { Allowed, FactDeclaration, Limits, Need, TextClass } from "./declaration.js";
import { Id } from "./id.js";
import { attributeOf } from "./names.js";
import { isMeasureName, measureOf } from "./measures.js";
import { Exact, parseExact } from "./exactjson.js";

/** The file is not the shape the SDK reads: the field named is absent, of another type or a word the field does not take. */
export class DefinitionsUnreadable extends Error {
  constructor(readonly field: string, why: string) {
    super(`the definitions file's ${field}: ${why}`);
    this.name = "DefinitionsUnreadable";
  }
}

/** One fact of a kind, as the file writes it and as its declaration reads. */
export interface DefinedFact {
  readonly name: string;
  readonly attribute: Id;
  readonly sensitive: boolean;
  readonly declaration: FactDeclaration;
  /** How the fact is held unique among its kind's units (`"unique": "exact"` or `"ignoring_case"` on the fact), or null when the file marks it not unique. */
  readonly unique: "exact" | "ignoring_case" | null;
}

/** A currency of the file: the name a developer writes and the measure id the project's naming gives it (`measureOf`). */
export interface DefinedMeasure {
  readonly name: string;
  readonly measure: Id;
}

/**
 * One kind of the file: its name and its facts, in the order the file lists them; the names of the facts it marks unique, each unique on
 * its own among the kind's units (src/unique.ts), each fact written with `"unique": "exact"` or `"ignoring_case"`, none when no fact writes one; and the currencies its units hold value in, none
 * when the kind writes no value.
 */
export interface DefinedKind {
  readonly name: string;
  readonly facts: readonly DefinedFact[];
  readonly unique: readonly string[];
  readonly measures: readonly DefinedMeasure[];
  /** The atom the kind is realized under (`"entity"`, `"membership"`, ...), or null when the file names none. */
  readonly atom: string | null;
  /** The member kinds a membership kind names in its `membership` part, in the file's order; none when the kind is no membership. */
  readonly memberKinds: readonly string[];
  /** The state fact of a record or membership kind, or null when the file names none. */
  readonly state: string | null;
  /** The first state a unit of the kind begins in, or null when the file names none. */
  readonly first: string | null;
}

/** A parameter of an operation kind as the file writes it: a fact's type by its word, or an existing unit of a kind. */
export type DefinedParameter =
  | { readonly name: string; readonly type: "time" | "amount" | "yes_no" | "text" | "bytes" | "number" | "decimal" }
  | { readonly name: string; readonly unit: string };

/** An operation kind of the file: its name, the one operation it is called under (its `grant` word) and its parameters. */
export interface DefinedOperation {
  readonly name: string;
  readonly grant: "start" | "state" | "retract" | "join" | "leave";
  readonly parameters: readonly DefinedParameter[];
}

/** What a definitions file makes for a project: every kind, every fact declaration once, in the order the file first names them, and every currency once. */
export interface Defined {
  readonly project: Id;
  /** The operation kinds the file holds, each by its name, grant and parameters. */
  readonly operations: readonly DefinedOperation[];
  readonly kinds: readonly DefinedKind[];
  readonly declarations: readonly FactDeclaration[];
  readonly measures: readonly DefinedMeasure[];
}

/** An object of the file, its fields read by name, each of a type. */
class Shape {
  constructor(readonly where: string, readonly members: { readonly [name: string]: Exact }) {}

  static of(where: string, value: Exact): Shape {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      throw new DefinitionsUnreadable(where, "is not an object");
    }
    const members: { [name: string]: Exact } = {};
    for (const [name, member] of Object.entries(value)) {
      members[name] = member;
    }
    return new Shape(where, members);
  }

  #member(name: string): Exact {
    const found = Object.hasOwn(this.members, name) ? this.members[name] : undefined;
    if (found === undefined) {
      throw new DefinitionsUnreadable(`${this.where}.${name}`, "is missing");
    }
    return found;
  }

  text(name: string): string {
    const found = this.#member(name);
    if (typeof found !== "string") {
      throw new DefinitionsUnreadable(`${this.where}.${name}`, "is not text");
    }
    return found;
  }

  whole(name: string): bigint {
    const found = this.#member(name);
    if (typeof found !== "bigint") {
      throw new DefinitionsUnreadable(`${this.where}.${name}`, "is not a whole number");
    }
    return found;
  }

  flag(name: string): boolean {
    const found = this.#member(name);
    if (typeof found !== "boolean") {
      throw new DefinitionsUnreadable(`${this.where}.${name}`, "is not true or false");
    }
    return found;
  }

  list(name: string): readonly Exact[] {
    const found = this.#member(name);
    if (found === null || typeof found !== "object" || !Array.isArray(found)) {
      throw new DefinitionsUnreadable(`${this.where}.${name}`, "is not a list");
    }
    return found;
  }

  shape(name: string): Shape {
    return Shape.of(`${this.where}.${name}`, this.#member(name));
  }

  member(name: string): Exact {
    return this.#member(name);
  }

  /** Whether the object writes a member of this name: an optional member of the file is read only when it is written. */
  has(name: string): boolean {
    return Object.hasOwn(this.members, name);
  }
}

const CLASSES: { readonly [word: string]: TextClass } = { digit: TextClass.Digit, letter: TextClass.Letter, space: TextClass.Space, punctuation: TextClass.Punctuation };

function classOf(where: string, word: Exact): TextClass {
  if (typeof word !== "string" || !Object.hasOwn(CLASSES, word)) {
    throw new DefinitionsUnreadable(where, "is not digit, letter, space or punctuation");
  }
  const found = CLASSES[word];
  if (found === undefined) {
    throw new DefinitionsUnreadable(where, "is not digit, letter, space or punctuation");
  }
  return found;
}

/** The values a yes or no allows, from its span over no (0) and yes (1). */
function allowedOf(where: string, low: bigint, high: bigint): Allowed {
  if (low === 0n && high === 0n) {
    return "no";
  }
  if (low === 1n && high === 1n) {
    return "yes";
  }
  if (low === 0n && high === 1n) {
    return "either";
  }
  throw new DefinitionsUnreadable(where, "is not a span over no (0) and yes (1): 0 and 0, 1 and 1, or 0 and 1");
}

/** The limits a fact's `limits` object writes, as the declaration takes them. */
function limitsOf(shape: Shape): Limits {
  const type = shape.text("type");
  switch (type) {
    case "time":
      return { type: "time", earliest: shape.whole("earliest"), latest: shape.whole("latest") };
    case "amount":
      return { type: "amount", least: shape.whole("least"), most: shape.whole("most") };
    case "yes_no":
      return { type: "yesNo", allowed: allowedOf(shape.where, shape.whole("low"), shape.whole("high")) };
    case "text": {
      const format = shape.list("format").map((word, at) => classOf(`${shape.where}.format[${at}]`, word));
      const base = { type: "text" as const, shortest: shape.whole("shortest"), longest: shape.whole("longest"), format: [...new Set(format)] };
      const choices = shape.member("choices");
      if (choices === "any") {
        return base;
      }
      const only = Shape.of(`${shape.where}.choices`, choices).list("only");
      const allowed = only.map((each, at) => {
        if (typeof each !== "string") {
          throw new DefinitionsUnreadable(`${shape.where}.choices.only[${at}]`, "is not text");
        }
        return each;
      });
      return { ...base, allowed };
    }
    case "bytes":
      return { type: "bytes", shortest: shape.whole("shortest"), longest: shape.whole("longest") };
    case "number":
      return { type: "number", least: shape.whole("least"), most: shape.whole("most") };
    case "decimal":
      return { type: "decimal", scale: shape.whole("scale"), least: shape.whole("least"), most: shape.whole("most") };
    default:
      throw new DefinitionsUnreadable(`${shape.where}.type`, `${JSON.stringify(type)} is not time, amount, yes_no, text, bytes, number or decimal`);
  }
}

/** The comparison a fact's optional `unique` writes (crates/front/src/definitions.rs: `exact` or `ignoring_case`); none when the fact writes none. */
function uniqueOf(fact: Shape): "exact" | "ignoring_case" | null {
  if (!fact.has("unique")) {
    return null;
  }
  const word = fact.text("unique");
  if (word === "exact" || word === "ignoring_case") {
    return word;
  }
  throw new DefinitionsUnreadable(`${fact.where}.unique`, "is not exact or ignoring_case");
}

function sameLimits(one: FactDeclaration, other: FactDeclaration): boolean {
  return JSON.stringify(one, (_name, held) => (typeof held === "bigint" ? held.toString() : held)) === JSON.stringify(other, (_name, held) => (typeof held === "bigint" ? held.toString() : held));
}

/** The currencies a kind writes in its `value`, each by its name and the project's id of it; none when the kind writes no value. */
function measuresOf(project: Id, kind: Shape): DefinedMeasure[] {
  if (!kind.has("value")) {
    return [];
  }
  const value = kind.shape("value");
  value.flag("owe");
  value.flag("hold");
  return value.list("measures").map((written, at) => {
    if (typeof written !== "string") {
      throw new DefinitionsUnreadable(`${value.where}.measures[${at}]`, "is not text");
    }
    if (!isMeasureName(written)) {
      throw new DefinitionsUnreadable(`${value.where}.measures[${at}]`, `${JSON.stringify(written)} is not a currency name: capital letters, digits and underscores, the first a letter`);
    }
    return { name: written, measure: measureOf(project, written) };
  });
}

/** The member kinds a kind of the file names in its `membership` part (crates/front/src/membership_def.rs), in the file's order; a kind with no membership part names none. */
function memberKindsOfKind(kind: Shape): readonly string[] {
  if (!kind.has("membership")) {
    return [];
  }
  const part = kind.shape("membership");
  return part.list("member_kinds").map((each, at) => {
    if (typeof each !== "string") {
      throw new DefinitionsUnreadable(`${part.where}.member_kinds[${at}]`, "names a kind that is not text");
    }
    return each;
  });
}

const TYPE_WORDS = ["time", "amount", "yes_no", "text", "bytes", "number", "decimal"] as const;
const GRANT_WORDS = ["start", "state", "retract", "join", "leave"] as const;

function typeWordOf(where: string, written: Exact): (typeof TYPE_WORDS)[number] {
  const found = TYPE_WORDS.find((word) => word === written);
  if (found === undefined) {
    throw new DefinitionsUnreadable(where, "is not a fact type");
  }
  return found;
}

/** The operation kind a kind of the file writes in its `operation`, read as far as a call needs: its name, grant and parameters. */
function operationOf(kind: Shape): DefinedOperation {
  const body = kind.shape("operation");
  const word = body.text("grant");
  const grant = GRANT_WORDS.find((each) => each === word);
  if (grant === undefined) {
    throw new DefinitionsUnreadable(`${body.where}.grant`, "is not start, state, retract, join or leave");
  }
  const parameters = body.list("parameters").map((written, at): DefinedParameter => {
    const parameter = Shape.of(`${body.where}.parameters[${at}]`, written);
    const name = parameter.text("name");
    const type = parameter.member("type");
    if (type !== null && typeof type === "object" && !Array.isArray(type)) {
      return { name, unit: Shape.of(`${parameter.where}.type`, type).text("unit") };
    }
    return { name, type: typeWordOf(`${parameter.where}.type`, type) };
  });
  return { name: body.text("name"), grant, parameters };
}

/**
 * The definitions `text` holds for the project whose wall is `project`: each fact's attribute by its name and its declaration by its limits and
 * need. A name two kinds write with the same limits is one declaration; with other limits it is the front's `FactConflict`, refused here too,
 * since one attribute holds one declaration.
 */
export function compileDefinitions(project: Id, text: string): Defined {
  const file = Shape.of("file", parseExact(text));
  const kinds: DefinedKind[] = [];
  const declarations: FactDeclaration[] = [];
  const measures: DefinedMeasure[] = [];
  const operations: DefinedOperation[] = [];
  const held = new Map<Id, FactDeclaration>();
  file.list("kinds").forEach((each, at) => {
    const kind = Shape.of(`kinds[${at}]`, each);
    if (kind.has("operation")) {
      operations.push(operationOf(kind));
    }
    const facts: DefinedFact[] = [];
    kind.list("facts").forEach((fact, place) => {
      const written = Shape.of(`${kind.where}.facts[${place}]`, fact);
      const name = written.text("name");
      const attribute = attributeOf(project, name);
      const need: Need = written.flag("required") ? "required" : "optional";
      const declaration: FactDeclaration = { attribute, limits: limitsOf(written.shape("limits")), need };
      const earlier = held.get(attribute);
      if (earlier === undefined) {
        held.set(attribute, declaration);
        declarations.push(declaration);
      } else if (!sameLimits(earlier, declaration)) {
        throw new DefinitionsUnreadable(`${written.where}`, `names the fact ${name} with other limits or another need than a kind before it`);
      }
      facts.push({ name, attribute, sensitive: written.flag("sensitive"), declaration, unique: uniqueOf(written) });
    });
    const own = measuresOf(project, kind);
    for (const each of own) {
      if (!measures.some((earlier) => earlier.measure === each.measure)) {
        measures.push(each);
      }
    }
    kinds.push({
      name: kind.text("name"),
      facts,
      unique: facts.filter((fact) => fact.unique !== null).map((fact) => fact.name),
      measures: own,
      atom: kind.has("atom") ? kind.text("atom") : null,
      memberKinds: memberKindsOfKind(kind),
      state: kind.has("state") ? kind.text("state") : null,
      first: kind.has("first") ? kind.text("first") : null,
    });
  });
  return { project, operations, kinds, declarations, measures };
}

/** The measure id of `currency` among the definitions, or that the file declares none of that name. */
export function measureIn(defined: Defined, currency: string): Id | null {
  const found = defined.measures.find((each) => each.name === currency);
  return found === undefined ? null : found.measure;
}

/** The declaration of `attribute` among the definitions, or that the file declares none. */
export function declarationOf(defined: Defined, attribute: Id): FactDeclaration | null {
  const found = defined.declarations.find((each) => each.attribute === attribute);
  return found === undefined ? null : found;
}

/** The kind named `name` among the definitions, or that the file holds none. */
export function kindOf(defined: Defined, name: string): DefinedKind | null {
  const found = defined.kinds.find((each) => each.name === name);
  return found === undefined ? null : found;
}
