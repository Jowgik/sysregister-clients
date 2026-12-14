// A key file (ADR 0005 section 4), in the form the `jowgik` command writes (crates/cli/src/key.rs): the Ed25519 secret and public
// half in base64, the origin and id the key was made with, and for each organization the key is placed on, the ids its claims name there.
// The SDK reads and writes the file's text; where the text lives (a download in a browser, a file in Node with mode 0600) is the
// caller's, so the SDK holds no file system. The SDK and the command read each other's files.

import { Fields, parseJson } from "./json.js";
import { Id, issueId, parseId } from "./id.js";
import { OriginKey, Place } from "./key.js";
import { equal, fromBase64, toBase64 } from "./octets.js";

/** The key file's text cannot be read as a key file. */
export class KeyFileUnreadable extends Error {
  constructor(readonly source: string, why: string) {
    super(`the key file ${source} cannot be read as a key file: ${why}`);
    this.name = "KeyFileUnreadable";
  }
}

/** The key is not placed on this organization: create the organization with it, begin it there, or place it. */
export class KeyOrganizationUnknown extends Error {
  constructor(readonly organization: Id) {
    super(`the key is not placed on the organization ${organization}: create the organization with it, begin it there, or place it`);
    this.name = "KeyOrganizationUnknown";
  }
}

export class KeyFile {
  readonly #organizations: Map<Id, Place>;

  private constructor(readonly key: OriginKey, readonly origin: Id, readonly id: Id, organizations: Map<Id, Place>) {
    this.#organizations = organizations;
  }

  /** A key made on this machine, placed on no organization yet. */
  static async made(): Promise<KeyFile> {
    return new KeyFile(await OriginKey.generate(), issueId(), issueId(), new Map());
  }

  /** The key file `text` holds, parsed once; `name` is what an error calls it. */
  static parse(name: string, text: string): KeyFile {
    const held = new Fields(name, parseJson(text));
    const organizations = new Map<Id, Place>();
    // The key file's field is `walls`: the `jowgik` command's file form, which the SDK reads and writes as it is.
    const placed = held.object("walls");
    for (const organizationText of placed.names()) {
      const organization = parseId(organizationText);
      const ids = placed.object(organizationText);
      organizations.set(organization, { organization, origin: parseId(ids.text("origin")), keyId: parseId(ids.text("id")), agent: parseId(ids.text("agent")), action: parseId(ids.text("action")) });
    }
    const key = OriginKey.fromSecret(fromBase64(held.text("secret")));
    if (!equal(key.publicBytes, fromBase64(held.text("public")))) {
      throw new KeyFileUnreadable(name, "its public half is not its secret's");
    }
    return new KeyFile(key, parseId(held.text("origin")), parseId(held.text("id")), organizations);
  }

  /** The file's text, in the command's form. */
  text(): string {
    const walls: { [organization: string]: { origin: string; id: string; agent: string; action: string } } = {};
    for (const [organization, place] of this.#organizations) {
      walls[organization] = { origin: place.origin, id: place.keyId, agent: place.agent, action: place.action };
    }
    return JSON.stringify({
      secret: toBase64(this.key.exportSecret()),
      public: toBase64(this.key.publicBytes),
      origin: this.origin,
      id: this.id,
      walls,
    });
  }

  /** The key placed on an organization: the ids its claims name there. */
  place(on: Place): void {
    this.#organizations.set(on.organization, on);
  }

  /** The place of this key on `organization`. */
  placeOn(organization: Id): Place {
    const found = this.#organizations.get(organization);
    if (found === undefined) {
      throw new KeyOrganizationUnknown(organization);
    }
    return found;
  }
}
