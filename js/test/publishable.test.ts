// The publishable key (crates/front/src/keys.rs `KeyKind`): the secret's 80-byte layout under its own prefix, read by the secret's one parser,
// never accepted as a secret, and redacted wherever it is shown. The bytes are made here from the fields each is read back to.

import assert from "node:assert/strict";
import { inspect } from "node:util";
import { test } from "node:test";
import {
  type Id,
  idBytes,
  issueId,
  PUBLISHABLE_PREFIX,
  PublishableKey,
  PublishableKeyUnreadable,
  randomBytes,
  SECRET_PREFIX,
  SecretKey,
  SecretKeyUnreadable,
  toBase64,
} from "../src/index.js";

/** The base64url, without padding, of `bytes`. */
function urlOf(bytes: Uint8Array): string {
  return toBase64(bytes).split("+").join("-").split("/").join("_").split("=").join("");
}

/** A seed and three ids, and the 80 bytes the front writes them as. */
function made(): { readonly seed: Uint8Array; readonly ids: readonly [Id, Id, Id]; readonly encoded: string } {
  const seed = randomBytes(32);
  const ids = [issueId(), issueId(), issueId()] as const;
  const bytes = new Uint8Array(80);
  bytes.set(seed, 0);
  ids.forEach((each, at) => bytes.set(idBytes(each), 32 + 16 * at));
  return { seed, ids, encoded: urlOf(bytes) };
}

test("a publishable key is read to the fields it was made from, as a secret of the same bytes is", () => {
  const each = made();
  const browser = PublishableKey.parse(PUBLISHABLE_PREFIX + each.encoded);
  const backend = SecretKey.parse(SECRET_PREFIX + each.encoded);
  assert.deepEqual([browser.wall, browser.origin, browser.id], each.ids);
  assert.deepEqual(browser.publicBytes, backend.publicBytes);
});

test("a publishable key is not a secret key and a secret is not a publishable key", () => {
  const each = made();
  assert.throws(() => SecretKey.parse(PUBLISHABLE_PREFIX + each.encoded), (failure: Error) => failure instanceof SecretKeyUnreadable);
  assert.throws(() => PublishableKey.parse(SECRET_PREFIX + each.encoded), (failure: Error) => failure instanceof PublishableKeyUnreadable);
});

test("a malformed publishable key is refused by the part that is wrong, and the refusal holds none of the text", () => {
  const each = made();
  for (const text of [PUBLISHABLE_PREFIX + each.encoded.slice(1), PUBLISHABLE_PREFIX + each.encoded + "A", PUBLISHABLE_PREFIX + "!".repeat(107), PUBLISHABLE_PREFIX]) {
    assert.throws(
      () => PublishableKey.parse(text),
      (failure: Error) => failure instanceof PublishableKeyUnreadable && !failure.message.includes(each.encoded) && !failure.message.includes("jk_secret_"),
    );
  }
});

test("a publishable key shows no seed when it is printed, serialized or inspected", () => {
  const each = made();
  const key = PublishableKey.parse(PUBLISHABLE_PREFIX + each.encoded);
  for (const shown of [JSON.stringify(key), inspect(key), String(key.toJSON())]) {
    assert.ok(!shown.includes(each.encoded));
    assert.ok(shown.includes("redacted"));
  }
});
