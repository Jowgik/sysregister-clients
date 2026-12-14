// A JSON reader that keeps every whole number exact: a definitions file writes limits as 64-bit whole numbers (an amount's most may be
// 9223372036854775807), which `JSON.parse` would round to a double. Every number here is read as a `bigint`; a number with a fraction or an
// exponent is no number the file takes and is refused, naming where. The front is the judge of the file's shape and of its limits; this
// reader only turns the text into values the SDK can read exactly.

export type Exact = null | boolean | bigint | string | readonly Exact[] | { readonly [name: string]: Exact };

/** The text is not JSON the definitions file is written in, with the offset it was found at. */
export class ExactJsonUnreadable extends Error {
  constructor(readonly at: number, why: string) {
    super(`the text is not readable as the definitions file's JSON at character ${at}: ${why}`);
    this.name = "ExactJsonUnreadable";
  }
}

const SPACE = " \t\n\r";
const DIGITS = "0123456789";

class Reader {
  #at = 0;

  constructor(readonly text: string) {}

  #fail(why: string): never {
    throw new ExactJsonUnreadable(this.#at, why);
  }

  #skip(): void {
    while (this.#at < this.text.length && SPACE.includes(this.text.charAt(this.#at))) {
      this.#at += 1;
    }
  }

  /** The whole text as one value, nothing after it. */
  whole(): Exact {
    const value = this.#value();
    this.#skip();
    if (this.#at < this.text.length) {
      this.#fail("more text after the value");
    }
    return value;
  }

  #word(word: string): void {
    if (this.text.startsWith(word, this.#at)) {
      this.#at += word.length;
    } else {
      this.#fail(`expected ${word}`);
    }
  }

  #value(): Exact {
    this.#skip();
    const first = this.text.charAt(this.#at);
    if (first === "{") {
      return this.#object();
    }
    if (first === "[") {
      return this.#list();
    }
    if (first === '"') {
      return this.#string();
    }
    if (first === "t") {
      this.#word("true");
      return true;
    }
    if (first === "f") {
      this.#word("false");
      return false;
    }
    if (first === "n") {
      this.#word("null");
      return null;
    }
    if (first === "-" || (first !== "" && DIGITS.includes(first))) {
      return this.#number();
    }
    return this.#fail("expected a value");
  }

  #number(): bigint {
    const start = this.#at;
    if (this.text.charAt(this.#at) === "-") {
      this.#at += 1;
    }
    const digits = this.#at;
    while (this.#at < this.text.length && DIGITS.includes(this.text.charAt(this.#at))) {
      this.#at += 1;
    }
    if (this.#at === digits) {
      this.#fail("a number holds digits");
    }
    if (this.text.charAt(digits) === "0" && this.#at - digits > 1) {
      this.#fail("a number has no leading zero");
    }
    const next = this.text.charAt(this.#at);
    if (next === "." || next === "e" || next === "E") {
      this.#fail("a number is a whole number: no fraction and no exponent");
    }
    return BigInt(this.text.slice(start, this.#at));
  }

  #string(): string {
    const start = this.#at;
    this.#at += 1;
    while (this.#at < this.text.length) {
      const char = this.text.charAt(this.#at);
      if (char === "\\") {
        this.#at += 2;
      } else if (char === '"') {
        this.#at += 1;
        try {
          const parsed: Exact = JSON.parse(this.text.slice(start, this.#at));
          if (typeof parsed !== "string") {
            this.#fail("not a text");
          }
          return parsed;
        } catch (failure) {
          if (failure instanceof ExactJsonUnreadable) {
            throw failure;
          }
          this.#at = start;
          return this.#fail("a text is malformed");
        }
      } else {
        this.#at += 1;
      }
    }
    this.#at = start;
    return this.#fail("a text is not closed");
  }

  #list(): Exact[] {
    this.#at += 1;
    const items: Exact[] = [];
    this.#skip();
    if (this.text.charAt(this.#at) === "]") {
      this.#at += 1;
      return items;
    }
    for (;;) {
      items.push(this.#value());
      this.#skip();
      const char = this.text.charAt(this.#at);
      this.#at += 1;
      if (char === "]") {
        return items;
      }
      if (char !== ",") {
        this.#at -= 1;
        this.#fail("expected , or ]");
      }
    }
  }

  #object(): { [name: string]: Exact } {
    this.#at += 1;
    const members: { [name: string]: Exact } = {};
    this.#skip();
    if (this.text.charAt(this.#at) === "}") {
      this.#at += 1;
      return members;
    }
    for (;;) {
      this.#skip();
      if (this.text.charAt(this.#at) !== '"') {
        this.#fail("expected a name");
      }
      const name = this.#string();
      this.#skip();
      if (this.text.charAt(this.#at) !== ":") {
        this.#fail("expected :");
      }
      this.#at += 1;
      if (Object.hasOwn(members, name)) {
        this.#fail(`the name ${JSON.stringify(name)} is written twice`);
      }
      members[name] = this.#value();
      this.#skip();
      const char = this.text.charAt(this.#at);
      this.#at += 1;
      if (char === "}") {
        return members;
      }
      if (char !== ",") {
        this.#at -= 1;
        this.#fail("expected , or }");
      }
    }
  }
}

/** The value `text` holds, every whole number a `bigint`. */
export function parseExact(text: string): Exact {
  return new Reader(text).whole();
}
