// The publishable key, the key a browser holds (ADR 0005 section 4; founder, 2026-11-27: "we take supbase key model"). The front makes one per
// environment beside the secret, shows it once in the product's creation, and gives it the secret's layout under its own prefix
// (crates/front/src/keys.rs `KeyKind`): `sreg_pub_` (or the older `jk_publishable_`) then the base64url, without padding, of the same 80 bytes. It is read by the one
// parser of that layout, the secret's, so the layout is held once.
//
// It is not a secret key and signs as no developer: no wall holds it until the founder rules the grants it carries (design.md 4.5), so the
// engine refuses every act and read it signs with its own code. The SDK takes it in `Sreg.connect` in place of a secret key, in a
// browser build too (tsconfig.browser.json): nothing here reads the environment or the file system.

import { Signer } from "./claim.js";
import { Id } from "./id.js";
import { SECRET_PREFIX, SecretKey, SecretKeyUnreadable } from "./secretkey.js";

/** What every publishable key starts with (crates/serve/src/keys.rs `PUBLISHABLE_PREFIX`). */
export const PUBLISHABLE_PREFIX = "sreg_pub_";

/** What publishable keys started with before 2026-12-14: read, never made. */
export const PUBLISHABLE_PREFIX_BEFORE = "jk_publishable_";

/** The key's text cannot be read as a publishable key; the reason names what is wrong, never the text. */
export class PublishableKeyUnreadable extends Error {
  constructor(readonly fault: string) {
    super(`the publishable key cannot be read: ${fault}`);
    this.name = "PublishableKeyUnreadable";
  }
}

/** A publishable key: the key itself and the three ids it holds. */
export class PublishableKey {
  readonly #held: SecretKey;

  private constructor(held: SecretKey) {
    this.#held = held;
  }

  /** The publishable key `text` holds: `sreg_pub_` (or the older `jk_publishable_`) and the layout of a secret, and no secret's text. */
  static parse(text: string): PublishableKey {
    const prefix = text.startsWith(PUBLISHABLE_PREFIX) ? PUBLISHABLE_PREFIX : text.startsWith(PUBLISHABLE_PREFIX_BEFORE) ? PUBLISHABLE_PREFIX_BEFORE : null;
    if (prefix === null) {
      throw new PublishableKeyUnreadable(`it does not start with ${PUBLISHABLE_PREFIX}`);
    }
    try {
      return new PublishableKey(SecretKey.parse(SECRET_PREFIX + text.slice(prefix.length)));
    } catch (failure) {
      if (failure instanceof SecretKeyUnreadable) {
        throw new PublishableKeyUnreadable(failure.fault);
      }
      throw failure;
    }
  }

  /** The project wall the key was made on. */
  get wall(): Id {
    return this.#held.wall;
  }

  /** The origin the key signs for. */
  get origin(): Id {
    return this.#held.origin;
  }

  /** The key's id. */
  get id(): Id {
    return this.#held.id;
  }

  /** The 32 bytes of the key's public half. */
  get publicBytes(): Uint8Array {
    return this.#held.publicBytes;
  }

  /** The signer of this key on `organization`, as the claim names `agent` and `action` there. */
  signer(organization: Id, agent: Id, action: Id): Signer {
    return this.#held.signer(organization, agent, action);
  }

  toJSON(): string {
    return "PublishableKey(redacted)";
  }

  [Symbol.for("nodejs.util.inspect.custom")](): string {
    return "PublishableKey(redacted)";
  }
}
