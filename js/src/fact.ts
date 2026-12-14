// A fact's value (crates/base/src/fact.rs): one typed variant of seven, numbered once. Its bytes are a time's, an amount's or a
// number's 8 big-endian, a decimal's units then its scale (each 8 big-endian), a yes or no's 1, text as UTF-8, bytes as they are.
// Whether a value stands in its declaration's limits is the engine's check, not the SDK's.

import { Id } from "./id.js";
import { concat, fromUtf8, i64, readI64, utf8 } from "./octets.js";

export type FactValue =
  | { readonly type: "time"; readonly micros: bigint }
  | { readonly type: "amount"; readonly minor: bigint }
  | { readonly type: "yesNo"; readonly flag: boolean }
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "bytes"; readonly bytes: Uint8Array }
  | { readonly type: "number"; readonly number: bigint }
  | { readonly type: "decimal"; readonly units: bigint; readonly scale: bigint };

export const value = {
  time: (micros: bigint): FactValue => ({ type: "time", micros }),
  amount: (minor: bigint): FactValue => ({ type: "amount", minor }),
  yesNo: (flag: boolean): FactValue => ({ type: "yesNo", flag }),
  text: (text: string): FactValue => ({ type: "text", text }),
  bytes: (bytes: Uint8Array): FactValue => ({ type: "bytes", bytes }),
  number: (number: bigint): FactValue => ({ type: "number", number }),
  decimal: (units: bigint, scale: bigint): FactValue => ({ type: "decimal", units, scale }),
};

/** The number a value's type has (crates/base/src/fact.rs `FactType`). */
export function factTypeNumber(of: FactValue): bigint {
  switch (of.type) {
    case "time":
      return 1n;
    case "amount":
      return 2n;
    case "yesNo":
      return 3n;
    case "text":
      return 4n;
    case "bytes":
      return 5n;
    case "number":
      return 6n;
    case "decimal":
      return 7n;
  }
}

/** The value's bytes, as the store and the leaf take them. */
export function encodeValue(of: FactValue): Uint8Array {
  switch (of.type) {
    case "time":
      return i64(of.micros);
    case "amount":
      return i64(of.minor);
    case "yesNo":
      return Uint8Array.of(of.flag ? 1 : 0);
    case "text":
      return utf8(of.text);
    case "bytes":
      return of.bytes;
    case "number":
      return i64(of.number);
    case "decimal":
      return concat([i64(of.units), i64(of.scale)]);
  }
}

/** Raised for stored bytes that are not a value of their type, or a type number no type has. */
export class ValueMalformed extends Error {
  constructor(readonly typeNumber: number, why: string) {
    super(`a fact value of type ${typeNumber} is malformed: ${why}`);
    this.name = "ValueMalformed";
  }
}

function whole(typeNumber: number, bytes: Uint8Array): bigint {
  if (bytes.length !== 8) {
    throw new ValueMalformed(typeNumber, `${bytes.length} bytes where 8 are held`);
  }
  return readI64(bytes, 0);
}

/** A stored value: its type number and its bytes (crates/base/src/fact.rs `decode`). */
export function decodeValue(typeNumber: number, bytes: Uint8Array): FactValue {
  switch (typeNumber) {
    case 1:
      return { type: "time", micros: whole(typeNumber, bytes) };
    case 2:
      return { type: "amount", minor: whole(typeNumber, bytes) };
    case 3: {
      const [only, ...rest] = bytes;
      if (only === undefined || rest.length > 0 || only > 1) {
        throw new ValueMalformed(typeNumber, "a yes or no is one byte, 0 or 1");
      }
      return { type: "yesNo", flag: only === 1 };
    }
    case 4:
      return { type: "text", text: fromUtf8(bytes) };
    case 5:
      return { type: "bytes", bytes };
    case 6:
      return { type: "number", number: whole(typeNumber, bytes) };
    case 7: {
      if (bytes.length !== 16) {
        throw new ValueMalformed(typeNumber, `${bytes.length} bytes where 16 are held`);
      }
      return { type: "decimal", units: readI64(bytes, 0), scale: readI64(bytes, 8) };
    }
    default:
      throw new ValueMalformed(typeNumber, "no fact type has this number");
  }
}

/** Whether a fact is asserted or taken back (crates/record/src/fact.rs `Stance`). */
export type Stance = "assert" | "retract";

export function stanceNumber(of: Stance): bigint {
  return of === "assert" ? 1n : 2n;
}

export function stanceOf(number: number): Stance {
  if (number === 1) {
    return "assert";
  }
  if (number === 2) {
    return "retract";
  }
  throw new ValueMalformed(number, "no stance has this number");
}

/** What a fact states about an action: an attribute and its value, with no stance (crates/engine/src/command.rs `ActFact`). */
export interface ActFactAsk {
  readonly attribute: Id;
  readonly value: FactValue;
}

/** What a fact states about a unit: an attribute, its value and whether it is asserted or taken back. */
export interface FactAsk {
  readonly attribute: Id;
  readonly value: FactValue;
  readonly stance: Stance;
}
