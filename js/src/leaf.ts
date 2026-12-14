// Leaf (crates/base/src/leaf.rs): the one hash formula. A leaf is the sha256 of its domain's tag, then each field as its tag and its
// bytes: fixed width for an id (16), a time or an integer (8, big-endian), a leaf (32) and a flag (1); a length of 4 bytes,
// big-endian, before text and bytes. The digest is @noble/hashes' sha256, the same in Node and in a browser.

import { sha256 } from "@noble/hashes/sha2";
import { Id, idBytes } from "./id.js";
import { concat, i64, u32, utf8 } from "./octets.js";

/** The domains the SDK hashes in: a trigger's proof, and a whole command or a read (crates/base/src/leaf.rs `Domain`). */
export enum Domain {
  Trigger = 0x11,
  Action = 0x12,
  Command = 0x14,
}

export type Field =
  | { readonly case: "id"; readonly id: Id }
  | { readonly case: "time"; readonly micros: bigint }
  | { readonly case: "leaf"; readonly hash: Uint8Array }
  | { readonly case: "int"; readonly number: bigint }
  | { readonly case: "flag"; readonly flag: boolean }
  | { readonly case: "text"; readonly text: string }
  | { readonly case: "bytes"; readonly bytes: Uint8Array }
  | { readonly case: "absent" };

export const field = {
  id: (id: Id): Field => ({ case: "id", id }),
  time: (micros: bigint): Field => ({ case: "time", micros }),
  leaf: (hash: Uint8Array): Field => ({ case: "leaf", hash }),
  int: (number: bigint): Field => ({ case: "int", number }),
  /** The field that counts a list of `length` entries (`Field::count`). */
  count: (length: number): Field => ({ case: "int", number: BigInt(length) }),
  flag: (flag: boolean): Field => ({ case: "flag", flag }),
  text: (text: string): Field => ({ case: "text", text }),
  bytes: (bytes: Uint8Array): Field => ({ case: "bytes", bytes }),
  absent: (): Field => ({ case: "absent" }),
};

function sized(content: Uint8Array): Uint8Array {
  return concat([u32(content.length), content]);
}

function feed(each: Field): Uint8Array {
  switch (each.case) {
    case "id":
      return concat([Uint8Array.of(1), idBytes(each.id)]);
    case "time":
      return concat([Uint8Array.of(2), i64(each.micros)]);
    case "leaf":
      return concat([Uint8Array.of(3), each.hash]);
    case "int":
      return concat([Uint8Array.of(4), i64(each.number)]);
    case "flag":
      return Uint8Array.of(5, each.flag ? 1 : 0);
    case "text":
      return concat([Uint8Array.of(6), sized(utf8(each.text))]);
    case "bytes":
      return concat([Uint8Array.of(7), sized(each.bytes)]);
    case "absent":
      return Uint8Array.of(8);
  }
}

/** The leaf of `fields` in `domain`: a sha256 digest made by the one formula. */
export function leaf(domain: Domain, fields: readonly Field[]): Uint8Array {
  return sha256(concat([Uint8Array.of(domain), ...fields.map(feed)]));
}
