// A fact declaration (crates/engine/src/declaration/fact.rs): an attribute with its fact type and its limits, each type holding
// exactly the parts it takes: a text a format, a length and, when stated, the only values it allows (`Choices::Only`; none stated admits
// every value its format and length admit), a decimal a scale, every type a low and a high limit.
// Whether the limits are the limits of the type is the engine's check (`LimitsReversed`, `LimitOutOfType` and the others).

import { Put } from "./bytes.js";
import { factTypeNumber, value } from "./fact.js";
import { Id } from "./id.js";
import { field, Field } from "./leaf.js";
import { utf8 } from "./octets.js";

/** A class of characters a text format admits, each by its bit (`Class`). */
export enum TextClass {
  Digit = 1,
  Letter = 2,
  Space = 4,
  Punctuation = 8,
}

/** The values a yes or no fact allows: no, yes, or either. */
export type Allowed = "no" | "yes" | "either";

export type Limits =
  | { readonly type: "time"; readonly earliest: bigint; readonly latest: bigint }
  | { readonly type: "amount"; readonly least: bigint; readonly most: bigint }
  | { readonly type: "yesNo"; readonly allowed: Allowed }
  | { readonly type: "text"; readonly shortest: bigint; readonly longest: bigint; readonly format: readonly TextClass[]; readonly allowed?: readonly string[] }
  | { readonly type: "bytes"; readonly shortest: bigint; readonly longest: bigint }
  | { readonly type: "number"; readonly least: bigint; readonly most: bigint }
  | { readonly type: "decimal"; readonly scale: bigint; readonly least: bigint; readonly most: bigint };

/** Whether a start must state a fact of the attribute (`Need`). */
export type Need = "optional" | "required";

export interface FactDeclaration {
  readonly attribute: Id;
  readonly limits: Limits;
  readonly need: Need;
}

/** The number a fact type has, by the type of the limits (`FactType`). */
function typeNumber(limits: Limits): bigint {
  switch (limits.type) {
    case "time":
      return factTypeNumber(value.time(0n));
    case "amount":
      return factTypeNumber(value.amount(0n));
    case "yesNo":
      return factTypeNumber(value.yesNo(false));
    case "text":
      return factTypeNumber(value.text(""));
    case "bytes":
      return factTypeNumber(value.bytes(new Uint8Array(0)));
    case "number":
      return factTypeNumber(value.number(0n));
    case "decimal":
      return factTypeNumber(value.decimal(0n, 0n));
  }
}

/** The low and the high limit, as the store takes them (`Limits::span`). */
function span(limits: Limits): readonly [bigint, bigint] {
  switch (limits.type) {
    case "time":
      return [limits.earliest, limits.latest];
    case "amount":
    case "number":
    case "decimal":
      return [limits.least, limits.most];
    case "yesNo":
      return limits.allowed === "no" ? [0n, 0n] : limits.allowed === "yes" ? [1n, 1n] : [0n, 1n];
    case "text":
    case "bytes":
      return [limits.shortest, limits.longest];
  }
}

function formatBits(format: readonly TextClass[]): bigint {
  return format.reduce((all, each) => all | BigInt(each), 0n);
}

/** A text's allowed values in the order the engine keeps them (a set of texts, ordered by their UTF-8 bytes), each once (`Choices::only`). */
function allowedOrdered(allowed: readonly string[]): readonly string[] {
  const kept = [...new Set(allowed)];
  return kept.sort((one, other) => compareBytes(utf8(one), utf8(other)));
}

function compareBytes(one: Uint8Array, other: Uint8Array): number {
  const shared = Math.min(one.length, other.length);
  for (let at = 0; at < shared; at += 1) {
    const difference = Number(one[at]) - Number(other[at]);
    if (difference !== 0) {
      return difference;
    }
  }
  return one.length - other.length;
}

/** The allowed values as the declaration's hash holds them (`Choices::encoded`): their count, then each text. */
function allowedBytes(allowed: readonly string[]): Uint8Array {
  const put = new Put().count(allowed.length);
  for (const each of allowed) {
    put.text(each);
  }
  return put.done();
}

function needNumber(need: Need): bigint {
  return need === "optional" ? 1n : 2n;
}

/** The declaration as fields of its command's hash (`FactDeclaration::fields`). */
export function declarationFields(declaration: FactDeclaration): Field[] {
  const { limits } = declaration;
  const [low, high] = span(limits);
  const fields: Field[] = [field.id(declaration.attribute), field.int(typeNumber(limits)), field.int(low), field.int(high)];
  switch (limits.type) {
    case "text":
      // The format's bits, then the allowed values, absent when every value is allowed.
      fields.push(field.int(formatBits(limits.format)), limits.allowed === undefined ? field.absent() : field.bytes(allowedBytes(allowedOrdered(limits.allowed))));
      break;
    case "decimal":
      fields.push(field.int(limits.scale), field.absent());
      break;
    default:
      fields.push(field.absent(), field.absent());
      break;
  }
  fields.push(field.int(needNumber(declaration.need)));
  return fields;
}

/** The declaration as a stored command holds it, after its case number (`Declare::put`): the attribute, the need, then the limits. */
export function putDeclaration(put: Put, declaration: FactDeclaration): void {
  const { limits } = declaration;
  const [low, high] = span(limits);
  put.id(declaration.attribute).number(needNumber(declaration.need));
  put.number(typeNumber(limits)).number(low).number(high);
  switch (limits.type) {
    case "text":
      // The format's bits, then the case of the allowed values: every value (case 1), or only these (case 2) with their count and each text.
      put.number(formatBits(limits.format));
      if (limits.allowed === undefined) {
        put.number(1n);
      } else {
        const ordered = allowedOrdered(limits.allowed);
        put.number(2n).count(ordered.length);
        for (const each of ordered) {
          put.text(each);
        }
      }
      break;
    case "decimal":
      put.number(limits.scale);
      break;
    default:
      break;
  }
}
