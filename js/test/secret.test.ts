// The developer's secret key and its place (ADR 0005 sections 4 and 5), held to the engine: crates/front/tests/secret_bytes.rs writes, at test time,
// secrets made by `keys::Secret` with the fields each was made from and the place the front answers for its key, to the folder JOWGIK_BYTES_DIR
// names (sdk/typescript/scripts/test.sh runs it before this). Nothing here is a typed expectation of the layout: each field is compared to the engine's.

import assert from "node:assert/strict";
import { createPublicKey, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { inspect } from "node:util";
import { test } from "node:test";
import {
  DeveloperAsked,
  Fields,
  fromBase64,
  fromHex,
  Id,
  keyNameOf,
  keyPlaceOf,
  message,
  OriginKey,
  parseId,
  parseJson,
  PlaceNotOfTheKey,
  placeHash,
  SECRET_PREFIX,
  SecretKey,
  SecretKeyUnreadable,
  toBase64,
  WireError,
} from "../src/index.js";
import { need } from "./env.js";

const SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

/** The secrets the engine wrote, each as its `Fields`. */
function written(): Fields[] {
  const text = readFileSync(join(need("JOWGIK_BYTES_DIR"), "secrets.json"), "utf8");
  return new Fields("secrets.json", { cases: parseJson(text) }).list("cases");
}

function id(fields: Fields, name: string): Id {
  return parseId(fields.text(name));
}

/** The base64url, without padding, of `bytes`. */
function urlOf(bytes: Uint8Array): string {
  return toBase64(bytes).split("+").join("-").split("/").join("_").split("=").join("");
}

test("every secret the engine made is read to the fields it was made from: seed, project wall, origin and key id", () => {
  const cases = written();
  assert.equal(cases.length, 2);
  for (const each of cases) {
    const key = SecretKey.parse(each.text("secret"));
    assert.equal(key.wall, id(each, "wall"));
    assert.equal(key.origin, id(each, "origin"));
    assert.equal(key.id, id(each, "key"));
    assert.deepEqual(key.publicBytes, OriginKey.fromSecret(fromHex(each.text("seed"))).publicBytes);
  }
});

test("a secret is signed for as its seed signs: a proof of the place read verifies under the key made from the engine's seed", () => {
  for (const each of written()) {
    const key = SecretKey.parse(each.text("secret"));
    const place = new Fields("place", each.object("place").toJson());
    const [agent, action] = [id(place.object("project"), "agent"), id(place.object("project"), "wall")];
    const proof = key.signer(key.wall, agent, action).proof(placeHash(key.id));
    assert.equal(proof.claim.organization, key.wall);
    assert.equal(proof.claim.origin, key.origin);
    assert.equal(proof.key, key.id);
    const seeded = createPublicKey({ key: Buffer.concat([SPKI_PREFIX, OriginKey.fromSecret(fromHex(each.text("seed"))).publicBytes]), format: "der", type: "spki" });
    assert.ok(verify(null, message(proof.claim, proof.key), seeded, proof.signature));
  }
  assert.equal(DeveloperAsked.Place, 13);
});

test("the key's name the SDK makes from its id is the name the engine wrote, and the place the front answers is read field by field", () => {
  for (const each of written()) {
    const key = SecretKey.parse(each.text("secret"));
    const answer = each.object("place");
    const place = keyPlaceOf(answer, key);
    assert.equal(place.key, id(answer, "key"));
    assert.equal(place.name, answer.text("name"));
    assert.equal(keyNameOf(place.environment, key.id), answer.text("name"));
    assert.equal(place.environment, answer.text("environment"));
    assert.equal(place.origin, id(answer, "origin"));
    assert.deepEqual(place.project, { wall: id(answer.object("project"), "wall"), agent: id(answer.object("project"), "agent") });
    if (answer.has("environment_wall")) {
      assert.deepEqual(place.environmentWall, { wall: id(answer.object("environment_wall"), "wall"), agent: id(answer.object("environment_wall"), "agent") });
    } else {
      assert.equal(place.environmentWall, null);
    }
  }
  const environments = written().map((each) => keyPlaceOf(each.object("place"), SecretKey.parse(each.text("secret"))).environment);
  assert.deepEqual(environments, ["sandbox", "production"]);
});

test("a key made before 2026-12-14, whose stored name carries the older jk_key_ prefix, is read at its place like a sreg_key_ one", () => {
  for (const each of written()) {
    const key = SecretKey.parse(each.text("secret"));
    const stored = each.object("place");
    const environment = keyPlaceOf(stored, key).environment;
    const older = keyNameOf(environment, key.id).replace(environment === "sandbox" ? "sreg_key_test_" : "sreg_key_live_", environment === "sandbox" ? "jk_key_test_" : "jk_key_live_");
    const json = stored.toJson();
    if (json === null || typeof json !== "object" || Array.isArray(json)) {
      throw new Error("the place is an object");
    }
    const place = keyPlaceOf(new Fields("place", { ...json, name: older }), key);
    assert.equal(place.name, older);
  }
});

test("an answer that is not for the secret's key, origin, project wall or name is refused by name, and an absent field is a wire error", () => {
  const [first, second] = written();
  if (first === undefined || second === undefined) {
    throw new Error("the engine wrote two secrets");
  }
  const key = SecretKey.parse(first.text("secret"));
  const other = second.object("place");
  const answer = new Fields("place", first.object("place").toJson());
  const json = first.object("place").toJson();
  if (json === null || typeof json !== "object" || Array.isArray(json)) {
    throw new Error("the place is an object");
  }
  const changes: ReadonlyArray<readonly [string, string]> = [
    ["key", "key"],
    ["origin", "origin"],
    ["name", "name"],
  ];
  for (const [field, named] of changes) {
    const wrong = new Fields("place", { ...json, [field]: field === "name" ? "jk_key_test_aaaaaaaaaaaaaaaaaaaaaaaa" : other.text(field) });
    assert.throws(() => keyPlaceOf(wrong, key), (failure: Error) => failure instanceof PlaceNotOfTheKey && failure.field === named);
  }
  const project = new Fields("place", { ...json, project: other.object("project").toJson() });
  assert.throws(() => keyPlaceOf(project, key), (failure: Error) => failure instanceof PlaceNotOfTheKey && failure.field === "project wall");
  const bare = Object.fromEntries(Object.entries(json).filter(([name]) => name !== "origin"));
  assert.throws(() => keyPlaceOf(new Fields("place", bare), key), WireError);
  assert.doesNotThrow(() => keyPlaceOf(answer, key));
});

test("a text that is not the front's layout is refused by a named error that never holds the text; the key shows no secret", () => {
  const [first] = written();
  if (first === undefined) {
    throw new Error("the engine wrote a secret");
  }
  const text = first.text("secret");
  const body = text.slice(SECRET_PREFIX.length);
  const last = body.slice(-1);
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  // The last character's two unused bits are zero in the one canonical form, so the next character in the alphabet sets one.
  assert.equal(alphabet.indexOf(last) % 4, 0);
  const raised = alphabet.charAt(alphabet.indexOf(last) + 1);
  const bytes = fromBase64(`${body.split("-").join("+").split("_").join("/")}=`);
  const foreign = (at: number, value: number): string => {
    const changed = Uint8Array.from(bytes);
    changed[at] = value;
    return `${SECRET_PREFIX}${urlOf(changed)}`;
  };
  const refused: ReadonlyArray<readonly [string, string]> = [
    ["", "it does not start with sreg_secret_"],
    [body, "it does not start with sreg_secret_"],
    [`jk_key_${body}`, "it does not start with sreg_secret_"],
    [SECRET_PREFIX, "after the prefix it is not 107 base64url characters"],
    [`${text}A`, "after the prefix it is not 107 base64url characters"],
    [text.slice(0, -1), "after the prefix it is not 107 base64url characters"],
    [`${SECRET_PREFIX}${body.slice(0, -1)}=`, "after the prefix it is not 107 base64url characters"],
    [`${SECRET_PREFIX}${body.slice(0, 10)}+${body.slice(11)}`, "after the prefix it is not 107 base64url characters"],
    [`${SECRET_PREFIX}${body.slice(0, 10)}/${body.slice(11)}`, "after the prefix it is not 107 base64url characters"],
    [`${SECRET_PREFIX}${body.slice(0, -1)}${raised}`, "it is not the canonical base64url of 80 bytes"],
    [JSON.stringify({ secret: body }), "it does not start with sreg_secret_"],
    [foreign(32 + 6, 0x40), "the project wall, the origin or the key id in it is not a version 7 id"],
    [foreign(48 + 6, 0x40), "the project wall, the origin or the key id in it is not a version 7 id"],
    [foreign(64 + 8, 0x00), "the project wall, the origin or the key id in it is not a version 7 id"],
  ];
  for (const [bad, why] of refused) {
    assert.throws(
      () => SecretKey.parse(bad),
      (failure: Error) => failure instanceof SecretKeyUnreadable && failure.fault === why && failure.message.includes(why) && !failure.message.includes(body) && !failure.message.includes(first.text("seed")),
      why,
    );
  }
  const key = SecretKey.parse(text);
  for (const shown of [JSON.stringify(key), inspect(key), String(key)]) {
    assert.ok(!shown.includes(body) && !shown.includes(first.text("seed")) && !shown.includes(key.wall), shown);
  }
});
