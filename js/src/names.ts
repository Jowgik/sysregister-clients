// The attribute id of a fact name (crates/front/src/names.rs; ADR 0005 section 5): a developer writes and reads facts by their names, the
// engine states them by attribute ids. One name in one project is one id, made by the engine's one derivation of an id from what it holds
// (`base::id::derived`) over the project's wall and the name, so the same file gives the same ids on every deploy and no table of names
// stands beside the record. Written here from that derivation, held equal to the front's by the front-backed test of the deploy.

import { Id, idAt } from "./id.js";
import { Domain, field, leaf } from "./leaf.js";

/** What the derivation is seeded with, so no other derivation of an id gives an attribute's (`names.rs` `SEED`). */
const SEED = "fact name of a project";

/** The longest a fact's name may be, in characters. */
const LONGEST = 64;

/** A text that is no fact name: 1 to 64 characters, each a lowercase ASCII letter, a digit or an underscore, the first a letter. */
export class FactNameMalformed extends Error {
  constructor(readonly given: string) {
    super(`${JSON.stringify(given)} is not a fact name: 1 to ${LONGEST} characters of lowercase letters, digits and underscores, the first a letter`);
    this.name = "FactNameMalformed";
  }
}

/** Whether `name` is a fact name. */
export function isFactName(name: string): boolean {
  return name.length >= 1 && name.length <= LONGEST && /^[a-z][a-z0-9_]*$/.test(name);
}

/** The attribute id of the fact named `name` in the project whose wall is `project`: the same name always gives the same id. */
export function attributeOf(project: Id, name: string): Id {
  if (!isFactName(name)) {
    throw new FactNameMalformed(name);
  }
  const seed = leaf(Domain.Action, [field.text(SEED), field.id(project), field.text(name)]);
  return idAt(0n, seed.subarray(0, 10));
}
