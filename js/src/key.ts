// An origin's key (ADR 0005 section 4; crates/trigger/src/key.rs): an Ed25519 key (RFC 8032) made on the developer's machine, in a
// browser or in Node by one code path: the pair is made by WebCrypto's generator and every signature is @noble/curves' Ed25519,
// which is deterministic (RFC 8032). The secret is the 32-byte seed; the private half is never sent and never printed.

import { ed25519 } from "@noble/curves/ed25519";
import { Id, issueId } from "./id.js";
import { equal } from "./octets.js";

const KEY_BYTES = 32;

/** A secret that is not 32 bytes. */
export class SecretNotThirtyTwoBytes extends Error {
  constructor(readonly length: number) {
    super(`a secret is ${KEY_BYTES} bytes, not ${length}`);
    this.name = "SecretNotThirtyTwoBytes";
  }
}

/** WebCrypto made no Ed25519 pair, or exported a private key that is not PKCS#8 of a 32-byte seed. */
export class KeyNotMade extends Error {
  constructor(why: string) {
    super(`the key was not made: ${why}`);
    this.name = "KeyNotMade";
  }
}

/** The private half of an origin's key. It has no `toString` that shows the secret and `inspect` shows none. */
export class OriginKey {
  readonly #seed: Uint8Array;
  /** The public key's 32 bytes. */
  readonly publicBytes: Uint8Array;

  private constructor(seed: Uint8Array) {
    if (seed.length !== KEY_BYTES) {
      throw new SecretNotThirtyTwoBytes(seed.length);
    }
    this.#seed = Uint8Array.from(seed);
    this.publicBytes = ed25519.getPublicKey(this.#seed);
  }

  /** A new key: the pair WebCrypto makes, its 32-byte seed read from the PKCS#8 form (RFC 8410: the seed is its last 32 bytes). */
  static async generate(): Promise<OriginKey> {
    const pair = await globalThis.crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
    if (!("privateKey" in pair)) {
      throw new KeyNotMade("WebCrypto made no pair");
    }
    const pkcs8 = new Uint8Array(await globalThis.crypto.subtle.exportKey("pkcs8", pair.privateKey));
    if (pkcs8.length !== 16 + KEY_BYTES) {
      throw new KeyNotMade(`its PKCS#8 form is ${pkcs8.length} bytes, not ${16 + KEY_BYTES}`);
    }
    const key = new OriginKey(pkcs8.subarray(16));
    const raw = new Uint8Array(await globalThis.crypto.subtle.exportKey("raw", pair.publicKey));
    if (!equal(raw, key.publicBytes)) {
      throw new KeyNotMade("its public half is not its secret's");
    }
    return key;
  }

  /** The key of a secret's 32 bytes. */
  static fromSecret(secret: Uint8Array): OriginKey {
    return new OriginKey(secret);
  }

  /** The secret's 32 bytes: for the key file's writer only. */
  exportSecret(): Uint8Array {
    return Uint8Array.from(this.#seed);
  }

  /** The signature of a message under this key (RFC 8032, section 5.1.6): 64 bytes. */
  sign(message: Uint8Array): Uint8Array {
    return ed25519.sign(message, this.#seed);
  }

  toJSON(): string {
    return "OriginKey(secret redacted)";
  }

  [Symbol.for("nodejs.util.inspect.custom")](): string {
    return "OriginKey(secret redacted)";
  }
}

/** The three ids a key is named by on one organization: its origin, its own id and its agent (crates/front/src/place.rs `KeyIds`). */
export interface KeyIds {
  readonly origin: Id;
  readonly id: Id;
  readonly agent: Id;
}

/** Where a key signs: the organization, the key's ids and the action its read and platform claims name there (`Place`). */
export interface Place {
  readonly organization: Id;
  readonly origin: Id;
  readonly keyId: Id;
  readonly agent: Id;
  readonly action: Id;
}

/** A new origin and key id for a key made before any organization issues its agent. */
export function newKeyIds(): { readonly origin: Id; readonly id: Id } {
  return { origin: issueId(), id: issueId() };
}
