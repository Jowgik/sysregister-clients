// The one encoding of the engine's bytes (crates/base/src/codec.rs): a whole number is its 8 bytes big-endian, a count its 8 bytes
// big-endian, an id its 16 bytes, a yes or no one byte (0 or 1), and a name or bytes a count then the content. `Put` writes them in
// the order a stored command holds them.

import { Id, idBytes } from "./id.js";
import { concat, i64, u64, utf8 } from "./octets.js";

export class Put {
  readonly #parts: Uint8Array[] = [];

  /** A whole number (i64). */
  number(value: bigint): this {
    this.#parts.push(i64(value));
    return this;
  }

  /** A count of what follows (u64). */
  count(value: number): this {
    this.#parts.push(u64(value));
    return this;
  }

  id(value: Id): this {
    this.#parts.push(idBytes(value));
    return this;
  }

  yesNo(value: boolean): this {
    this.#parts.push(Uint8Array.of(value ? 1 : 0));
    return this;
  }

  /** Bytes with their count. */
  bytes(content: Uint8Array): this {
    this.count(content.length);
    this.#parts.push(content);
    return this;
  }

  /** A name, as its UTF-8 bytes with their count. */
  text(value: string): this {
    return this.bytes(utf8(value));
  }

  /** Bytes with no count: a fixed width the reader knows (a proof's 32-byte payload and 64-byte signature). */
  raw(content: Uint8Array): this {
    this.#parts.push(content);
    return this;
  }

  done(): Uint8Array {
    return concat(this.#parts);
  }
}
