// Where a developer's secret key signs (ADR 0005 section 5; crates/front/src/keys.rs `PlaceAnswer`): the secret holds the key, the project wall
// and the origin; the front answers the rest on `GET /v1/keys/{key}/place`: the key's name and environment, and the first agent of the project
// wall and of the environment's wall (left out until that wall is founded). The answer is read by its fields, and it is held to the secret it
// was asked for: an answer for another key, origin or project wall is refused, never used.

import { Target } from "./developer.js";
import { Fields, WireError } from "./json.js";
import { Id, idBytes, parseId } from "./id.js";
import { toHex } from "./octets.js";
import { SecretKey } from "./secretkey.js";

/** A wall and the first agent of it, which the key's claims name there. */
export interface Home {
  readonly wall: Id;
  readonly agent: Id;
}

/** Where the key signs, as the front answers it. */
export interface KeyPlace {
  readonly key: Id;
  /** The key's name: `sreg_key_test_` or `sreg_key_live_` (or the older `jk_key_` form) and 24 letters. */
  readonly name: string;
  readonly environment: Target;
  readonly origin: Id;
  /** Where a deploy's claims name the project. */
  readonly project: Home;
  /** Where the environment's acts are signed; null until the wall is founded. */
  readonly environmentWall: Home | null;
}

/** The front's place answer is not for the key that asked: the field named is another than the secret's. */
export class PlaceNotOfTheKey extends Error {
  constructor(readonly field: string) {
    super(`the front's place answer is not for this secret key: its ${field} is not the key's`);
    this.name = "PlaceNotOfTheKey";
  }
}

/** The key's environment has no wall founded yet, so no act or read of its data can be signed. */
export class EnvironmentWallNotFounded extends Error {
  constructor(readonly environment: Target) {
    super(`the ${environment} environment's wall is not founded yet: the key cannot sign for it`);
    this.name = "EnvironmentWallNotFounded";
  }
}

const LETTERS = "0123456789abcdefghijklmnopqrstuv";
const NAME_LETTERS = 24;

/** The name of key `key` of `environment`: the environment's prefix and 24 base32 letters of the id's last 120 bits (`Environment::key_name`). */
export function keyNameOf(environment: Target, key: Id): string {
  return prefixOf(environment) + lettersOf(key);
}

/** The two prefixes a key's stored name can carry: the current front's and the older one's, for keys made before 2026-12-14. */
function prefixOf(environment: Target): string {
  return environment === "sandbox" ? "sreg_key_test_" : "sreg_key_live_";
}

function olderPrefixOf(environment: Target): string {
  return environment === "sandbox" ? "jk_key_test_" : "jk_key_live_";
}

function lettersOf(key: Id): string {
  const bits = BigInt(`0x${toHex(idBytes(key))}`);
  let letters = "";
  for (let letter = NAME_LETTERS - 1; letter >= 0; letter -= 1) {
    letters += LETTERS.charAt(Number((bits >> BigInt(letter * 5)) & 31n));
  }
  return letters;
}

/** Both names key `key` of `environment` can be stored under: the current prefix and the older prefix the front still reads. */
export function keyNamesOf(environment: Target, key: Id): readonly string[] {
  return [prefixOf(environment) + lettersOf(key), olderPrefixOf(environment) + lettersOf(key)];
}

function homeOf(fields: Fields): Home {
  return { wall: parseId(fields.text("wall")), agent: parseId(fields.text("agent")) };
}

function targetOf(text: string, where: string): Target {
  if (text === "sandbox" || text === "production") {
    return text;
  }
  throw new WireError(where, `environment ${JSON.stringify(text)} is neither sandbox nor production`);
}

/** The place the front's answer `fields` shows for `secret`'s key, held to the secret. */
export function keyPlaceOf(fields: Fields, secret: SecretKey): KeyPlace {
  const environment = targetOf(fields.text("environment"), fields.where);
  const place: KeyPlace = {
    key: parseId(fields.text("key")),
    name: fields.text("name"),
    environment,
    origin: parseId(fields.text("origin")),
    project: homeOf(fields.object("project")),
    environmentWall: fields.has("environment_wall") ? homeOf(fields.object("environment_wall")) : null,
  };
  if (place.key !== secret.id) {
    throw new PlaceNotOfTheKey("key");
  }
  if (place.origin !== secret.origin) {
    throw new PlaceNotOfTheKey("origin");
  }
  if (place.project.wall !== secret.wall) {
    throw new PlaceNotOfTheKey("project wall");
  }
  if (!keyNamesOf(environment, place.key).includes(place.name)) {
    throw new PlaceNotOfTheKey("name");
  }
  return place;
}
