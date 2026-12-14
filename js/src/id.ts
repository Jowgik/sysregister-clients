// An id is a uuid version 7 (crates/base/src/id.rs): issued by the maker of the act, parsed from outside text, never any other uuid.
// Its text is the lower-case hyphenated form Rust's `Uuid::to_string` writes, so the same id is the same text on both sides.

import { fromHex, toHex } from "./octets.js";

/** `length` bytes of the system's randomness (WebCrypto's generator, the same in Node and in a browser). */
export function randomBytes(length: number): Uint8Array {
  return globalThis.crypto.getRandomValues(new Uint8Array(length));
}

declare const idBrand: unique symbol;

/** A uuid version 7, as lower-case hyphenated text. Made only by `parseId`, `issueId`, `idAt` and `idFromBytes`. */
export type Id = string & { readonly [idBrand]: true };

const HEX = "0123456789abcdef";
const DASHES = [8, 13, 18, 23];
const MICROS_PER_MILLI = 1000n;
const MILLIS_MOST = 0xffff_ffff_ffffn;

/** Text or bytes that are no id, with the reason. */
export class IdMalformed extends Error {
  constructor(readonly text: string, readonly why: "not a uuid" | "not version 7 of RFC 9562") {
    super(`the id ${JSON.stringify(text)} is refused: ${why}`);
    this.name = "IdMalformed";
  }
}

/** Outside text naming an id: refused unless it is a uuid of version 7 and variant RFC 4122 (crates/base/src/id.rs `parse`). */
export function parseId(text: string): Id {
  const lower = text.toLowerCase();
  if (lower.length !== 36) {
    throw new IdMalformed(text, "not a uuid");
  }
  for (let at = 0; at < lower.length; at += 1) {
    const char = lower.charAt(at);
    if (DASHES.includes(at) ? char !== "-" : !HEX.includes(char)) {
      throw new IdMalformed(text, "not a uuid");
    }
  }
  if (lower.charAt(14) !== "7" || !"89ab".includes(lower.charAt(19))) {
    throw new IdMalformed(text, "not version 7 of RFC 9562");
  }
  return lower as Id;
}

/** The sixteen bytes of an id. */
export function idBytes(id: Id): Uint8Array {
  return fromHex(id.split("-").join(""));
}

/** The id sixteen bytes hold: refused unless version 7. */
export function idFromBytes(bytes: Uint8Array): Id {
  if (bytes.length !== 16) {
    throw new IdMalformed(toHex(bytes), "not a uuid");
  }
  const hex = toHex(bytes);
  return parseId(`${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`);
}

/**
 * The id the ten bytes `random` give at `millis`: a version 7 whose time field is that time, as the uuid crate's
 * `Builder::from_unix_timestamp_millis` lays it out (the same layout `base::id::derive` uses).
 */
export function idAt(millis: bigint, random: Uint8Array): Id {
  if (random.length !== 10 || millis < 0n || millis > MILLIS_MOST) {
    throw new IdMalformed(toHex(random), "not a uuid");
  }
  const bytes = new Uint8Array(16);
  const view = new DataView(bytes.buffer);
  const given = new DataView(random.buffer, random.byteOffset, random.byteLength);
  view.setUint32(0, Number(millis >> 16n));
  view.setUint16(4, Number(millis & 0xffffn));
  view.setUint8(6, 0x70 | (given.getUint8(0) & 0x0f));
  view.setUint8(7, given.getUint8(1));
  view.setUint8(8, (given.getUint8(2) & 0x3f) | 0x80);
  for (let at = 3; at < 10; at += 1) {
    view.setUint8(6 + at, given.getUint8(at));
  }
  return idFromBytes(bytes);
}

/** A new id, made now from the system's randomness. */
export function issueId(): Id {
  return idAt(BigInt(Date.now()), randomBytes(10));
}

/** The time an id's time field holds, in microseconds (crates/base/src/id.rs `micros`). */
export function idMicros(id: Id): bigint {
  const bytes = idBytes(id);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return (BigInt(view.getUint32(0)) * 0x10000n + BigInt(view.getUint16(4))) * MICROS_PER_MILLI;
}
