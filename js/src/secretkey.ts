// The developer's secret key, behind one type (ADR 0005 section 4; founder, 2026-11-27: "we take supbase key model", "yes. agreed" to the secret
// shown once, Sreg keeping only its public half): the front returns each environment's secret once, when a product is created. A developer's
// backend holds it as one string in one place, the environment variable SREG_SECRET_KEY, and reads it with `SecretKey.parse`: the one parser
// of the key's text.
//
// The text is the front's (crates/serve/src/keys.rs `Secret`): `sreg_secret_` (or the older `jk_secret_` for a key made before 2026-12-14) then the base64url, without padding, of 80 bytes in this order: the
// Ed25519 seed (32), the project wall (16), the origin (16) and the key id (16). Nothing else is read. The agent, the environment and the
// environment's wall are not in it: the front answers them (`GET /v1/keys/{key}/place`, `KeyPlace`).
// The text is never kept: `parse` reads it into the key and holds no copy, no error here holds it, and the key's `toJSON` and inspection show none.

import { Signer } from "./claim.js";
import { Id, idFromBytes } from "./id.js";
import { OriginKey } from "./key.js";

/** The environment variable a developer's backend holds its secret key in. */
export const SECRET_KEY_VARIABLE = "SREG_SECRET_KEY";

/** What every secret starts with (crates/serve/src/keys.rs `SECRET_PREFIX`): what the front makes from 2026-12-14. */
export const SECRET_PREFIX = "sreg_secret_";

/** What secrets started with before 2026-12-14: read for the keys already handed out, never made. */
export const SECRET_PREFIX_BEFORE = "jk_secret_";

const SEED_BYTES = 32;
const ID_BYTES = 16;
const SECRET_BYTES = SEED_BYTES + 3 * ID_BYTES;
/** The characters the base64url, without padding, of 80 bytes takes. */
const ENCODED_CHARACTERS = 107;
/** The base64url alphabet (RFC 4648 section 5): the value of a character is its place here. */
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** Why a text is not a secret key: each is named, and none holds the text. */
export type SecretKeyFault =
  | "it does not start with sreg_secret_"
  | "after the prefix it is not 107 base64url characters"
  | "it is not the canonical base64url of 80 bytes"
  | "the project wall, the origin or the key id in it is not a version 7 id";

/** The key's text cannot be read as a secret key; the reason names what is wrong, never the text. */
export class SecretKeyUnreadable extends Error {
  constructor(readonly fault: SecretKeyFault) {
    super(`the secret key cannot be read: ${fault}`);
    this.name = "SecretKeyUnreadable";
  }
}

/** The variable that holds the secret key is not set. */
export class SecretKeyAbsent extends Error {
  constructor() {
    super(`${SECRET_KEY_VARIABLE} is not set: set it to the secret key the front returned when the product was created`);
    this.name = "SecretKeyAbsent";
  }
}

/** The 80 bytes of the base64url `body`: exactly 107 characters of the alphabet whose unused last bits are zero, the one form the front writes and reads. */
function decoded(body: string): Uint8Array {
  if (body.length !== ENCODED_CHARACTERS) {
    throw new SecretKeyUnreadable("after the prefix it is not 107 base64url characters");
  }
  const bytes = new Uint8Array(SECRET_BYTES);
  let held = 0;
  let bits = 0;
  let at = 0;
  for (const character of body) {
    const value = ALPHABET.indexOf(character);
    if (value < 0) {
      bytes.fill(0);
      throw new SecretKeyUnreadable("after the prefix it is not 107 base64url characters");
    }
    held = (held << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[at] = (held >> bits) & 0xff;
      at += 1;
      held &= (1 << bits) - 1;
    }
  }
  if (at !== SECRET_BYTES || held !== 0) {
    bytes.fill(0);
    throw new SecretKeyUnreadable("it is not the canonical base64url of 80 bytes");
  }
  return bytes;
}

/** A secret key: the key itself and the three ids the secret holds. */
export class SecretKey {
  readonly #key: OriginKey;

  private constructor(key: OriginKey, /** The project wall the key was made on. */ readonly wall: Id, /** The origin the key signs for. */ readonly origin: Id, /** The key's id. */ readonly id: Id) {
    this.#key = key;
  }

  /** The secret key `text` holds, read by the front's layout and no other. */
  static parse(text: string): SecretKey {
    if (!text.startsWith(SECRET_PREFIX) && !text.startsWith(SECRET_PREFIX_BEFORE)) {
      throw new SecretKeyUnreadable("it does not start with sreg_secret_");
    }
    const prefix = text.startsWith(SECRET_PREFIX) ? SECRET_PREFIX : SECRET_PREFIX_BEFORE;
    const bytes = decoded(text.slice(prefix.length));
    try {
      const at = (start: number): Id => idFromBytes(bytes.subarray(start, start + ID_BYTES));
      const key = OriginKey.fromSecret(bytes.subarray(0, SEED_BYTES));
      return new SecretKey(key, at(SEED_BYTES), at(SEED_BYTES + ID_BYTES), at(SEED_BYTES + 2 * ID_BYTES));
    } catch {
      throw new SecretKeyUnreadable("the project wall, the origin or the key id in it is not a version 7 id");
    } finally {
      bytes.fill(0);
    }
  }

  /** The secret key the variable `SREG_SECRET_KEY` holds in `variables` (`process.env` in Node). */
  static in(variables: { readonly [name: string]: string | undefined }): SecretKey {
    const text = variables[SECRET_KEY_VARIABLE];
    if (text === undefined || text === "") {
      throw new SecretKeyAbsent();
    }
    return SecretKey.parse(text);
  }

  /** The 32 bytes of the key's public half. */
  get publicBytes(): Uint8Array {
    return this.#key.publicBytes;
  }

  /** The signer of this key on `organization`, a wall the front placed it on, as the claim names `agent` and `action` there. */
  signer(organization: Id, agent: Id, action: Id): Signer {
    return new Signer(this.#key, { organization, origin: this.origin, keyId: this.id, agent, action });
  }

  toJSON(): string {
    return "SecretKey(secret redacted)";
  }

  [Symbol.for("nodejs.util.inspect.custom")](): string {
    return "SecretKey(secret redacted)";
  }
}
