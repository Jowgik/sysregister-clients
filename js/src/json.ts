// Outside JSON enters through one reader (the SDK's side of core-rules.md bar 11): a text is parsed into `Json`, and every field a
// route's answer must hold is read by name, a missing or mistyped field being a `WireError` naming it: no default stands for an
// absent field.

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** The front's answer is not shaped as its contract says: the field named is absent or of another type. */
export class WireError extends Error {
  constructor(readonly where: string, readonly why: string) {
    super(`${where}: ${why}`);
    this.name = "WireError";
  }
}

/** The JSON a text holds. */
export function parseJson(text: string): Json {
  try {
    return JSON.parse(text);
  } catch (failure) {
    throw new WireError("the reply", `not JSON (${failure instanceof Error ? failure.message : "unreadable"}): ${JSON.stringify(text.slice(0, 200))}`);
  }
}

/** A JSON object whose fields are read by name. */
export class Fields {
  readonly #object: { [key: string]: Json };

  constructor(readonly where: string, json: Json) {
    if (json === null || typeof json !== "object" || Array.isArray(json)) {
      throw new WireError(where, "not a JSON object");
    }
    this.#object = json;
  }

  has(name: string): boolean {
    return Object.hasOwn(this.#object, name);
  }

  /** The object as JSON. */
  toJson(): Json {
    return this.#object;
  }

  /** The names of the fields held. */
  names(): string[] {
    return Object.keys(this.#object);
  }

  #get(name: string): Json {
    const found = Object.hasOwn(this.#object, name) ? this.#object[name] : undefined;
    if (found === undefined) {
      throw new WireError(this.where, `no field ${name}`);
    }
    return found;
  }

  text(name: string): string {
    const found = this.#get(name);
    if (typeof found !== "string") {
      throw new WireError(this.where, `field ${name} is not text`);
    }
    return found;
  }

  number(name: string): number {
    const found = this.#get(name);
    if (typeof found !== "number" || !Number.isInteger(found)) {
      throw new WireError(this.where, `field ${name} is not a whole number`);
    }
    return found;
  }

  boolean(name: string): boolean {
    const found = this.#get(name);
    if (typeof found !== "boolean") {
      throw new WireError(this.where, `field ${name} is not a yes or no`);
    }
    return found;
  }

  object(name: string): Fields {
    return new Fields(`${this.where}.${name}`, this.#get(name));
  }

  list(name: string): Fields[] {
    const found = this.#get(name);
    if (!Array.isArray(found)) {
      throw new WireError(this.where, `field ${name} is not a list`);
    }
    return found.map((each, at) => new Fields(`${this.where}.${name}[${at}]`, each));
  }

  /** A list of texts: each element is text. */
  texts(name: string): string[] {
    const found = this.#get(name);
    if (!Array.isArray(found)) {
      throw new WireError(this.where, `field ${name} is not a list`);
    }
    return found.map((each, at) => {
      if (typeof each !== "string") {
        throw new WireError(`${this.where}.${name}[${at}]`, "not text");
      }
      return each;
    });
  }

  /** The field is JSON null: the only case a route's answer states an absence, as `code` of an applied outcome. */
  isNull(name: string): boolean {
    return this.#get(name) === null;
  }
}
