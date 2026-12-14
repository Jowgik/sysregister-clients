// The one place bytes are made and read (ADR 0005 section 5: the SDK runs in Node and in a browser by one code path). Every byte
// string in the SDK is a `Uint8Array`; nothing here or elsewhere reads `Buffer`, `node:crypto` or `node:fs`. Whole numbers are
// big-endian, as crates/base/src/codec.rs writes them.

const UTF8 = new TextEncoder();
const UTF8_STRICT = new TextDecoder("utf-8", { fatal: true });

export function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((all, each) => all + each.length, 0));
  let at = 0;
  for (const each of parts) {
    out.set(each, at);
    at += each.length;
  }
  return out;
}

export function utf8(text: string): Uint8Array {
  return UTF8.encode(text);
}

/** Text from bytes that are UTF-8 whole, else the decoder's own error. */
export function fromUtf8(bytes: Uint8Array): string {
  return UTF8_STRICT.decode(bytes);
}

/** A whole number as its 8 bytes, big-endian two's complement (i64). */
export function i64(value: bigint): Uint8Array {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigInt64(0, value);
  return out;
}

/** A count as its 8 bytes, big-endian (u64). */
export function u64(value: number): Uint8Array {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigUint64(0, BigInt(value));
  return out;
}

/** A length as 4 bytes, big-endian (u32). */
export function u32(value: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value);
  return out;
}

export function readI64(bytes: Uint8Array, at: number): bigint {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getBigInt64(at);
}

export function equal(one: Uint8Array, other: Uint8Array): boolean {
  return one.length === other.length && one.every((byte, at) => byte === other[at]);
}

export function toHex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function fromHex(text: string): Uint8Array {
  if (text.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(text)) {
    throw new Base64Malformed(text);
  }
  return Uint8Array.from({ length: text.length / 2 }, (_each, at) => parseInt(text.slice(at * 2, at * 2 + 2), 16));
}

/** Text that is not base64 (RFC 4648, with padding). */
export class Base64Malformed extends Error {
  constructor(readonly text: string) {
    super(`${JSON.stringify(text.slice(0, 40))} is not base64`);
    this.name = "Base64Malformed";
  }
}

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  }
  return btoa(binary);
}

export function fromBase64(text: string): Uint8Array {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text) || text.length % 4 !== 0) {
    throw new Base64Malformed(text);
  }
  return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
}
