// What the SDK holds without a front: ids, the leaf, keys and key files, and the command's own rules. The bytes' agreement with the
// engine's is proved against a running front (front.test.ts); these tests hold what no front is needed for.

import assert from "node:assert/strict";
import { createHash, createPublicKey, verify } from "node:crypto";
import { readKeyFile, writeKeyFile } from "./support.js";
import { existsSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import { inspect } from "node:util";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  actionOf,
  Asked,
  called,
  CONTRACT_VERSION,
  Domain,
  Fields,
  headHolds,
  headMessage,
  idBytes,
  Json,
  kindDeclaringOf,
  organizationKindsOf,
  pathOf,
  readHash,
  readNamedHash,
  fetchWithWake,
  wakeDelaySeconds,
  SregTransportError,
  readNumberedHash,
  routes,
  signedHeadOf,
  WireError,
  emptyContent,
  encode,
  field,
  hash,
  IdMalformed,
  idMicros,
  issueId,
  KeyFile,
  KeyOrganizationUnknown,
  leaf,
  NoSingleOperation,
  Operation,
  OriginKey,
  parseId,
  readI64,
  Signer,
  toBase64,
  toHex,
  used,
  utf8,
  value,
} from "../src/index.js";

const SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

test("a waking product's gate answers are retried with backoff to the cap: the contract read wakes a paused product once, a 503 waits its Retry-After, and the cap ends in a transport error naming the status and the wait", async () => {
  assert.equal(wakeDelaySeconds(503, "", "1"), 1);
  assert.equal(wakeDelaySeconds(503, "", "9"), 5);
  assert.equal(wakeDelaySeconds(503, "", null), null);
  assert.equal(wakeDelaySeconds(403, '{"refused":"unproven"}', null), 1);
  assert.equal(wakeDelaySeconds(403, '{"refused":"JG079"}', null), null);
  assert.equal(wakeDelaySeconds(200, "", null), null);
  const original = globalThis.fetch;
  try {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      if (calls === 1) {
        return new Response("", { status: 503, headers: { "retry-after": "0.01" } });
      }
      return new Response('{"ok":true}', { status: 200 });
    }) as typeof fetch;
    const answer = await fetchWithWake("http://example.invalid/x", { method: "GET" }, "GET", "/x", true, 200);
    assert.equal(answer.status, 200);
    assert.equal(calls, 2);
    const seen: string[] = [];
    globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
      seen.push(String(input));
      return new Response('{"refused":"unproven"}', { status: 403 });
    }) as typeof fetch;
    await assert.rejects(() => fetchWithWake("http://example.invalid/v1/keys/k/place", { method: "GET" }, "GET", "/v1/keys/k/place", true, 40), (failure: Error) => failure instanceof SregTransportError && failure.message.includes("403"));
    assert.equal(seen[0], "http://example.invalid/v1/keys/k/place");
    assert.equal(seen[1], "http://example.invalid/v1/contract");
    assert.equal(seen[2], "http://example.invalid/v1/keys/k/place");
    assert.ok(seen.length >= 3);
    assert.equal(seen.filter((each) => each === "http://example.invalid/v1/contract").length, 1);
    let codeCalls = 0;
    globalThis.fetch = (async () => {
      codeCalls += 1;
      return new Response('{"code":"JG079","outcome":"refused"}', { status: 409 });
    }) as typeof fetch;
    const refused = await fetchWithWake("http://example.invalid/x", { method: "GET" }, "GET", "/x", true, 200);
    assert.equal(refused.status, 409);
    assert.equal(codeCalls, 1);
  } finally {
    globalThis.fetch = original;
  }
});

test("an id is a uuid version 7: issued ones parse, other versions and text are refused", () => {
  const issued = issueId();
  assert.equal(parseId(issued), issued);
  assert.throws(() => parseId("550e8400-e29b-41d4-a716-446655440000"), (failure: Error) => failure instanceof IdMalformed && failure.why === "not version 7 of RFC 9562");
  assert.throws(() => parseId("not an id"), (failure: Error) => failure instanceof IdMalformed && failure.why === "not a uuid");
  assert.throws(() => parseId("0195000000007000f000000000000c01"), IdMalformed);
  assert.equal(parseId("01950000-0000-7000-8000-000000000C01"), "01950000-0000-7000-8000-000000000c01");
});

test("an issued id holds the time it was issued at, in microseconds", () => {
  const before = BigInt(Date.now()) * 1000n;
  const issued = issueId();
  const after = BigInt(Date.now()) * 1000n;
  assert.ok(idMicros(issued) >= before - 1000n && idMicros(issued) <= after, `${idMicros(issued)} outside ${before}..${after}`);
});

test("each operation has its own action id, derived from its number alone", () => {
  const actions = [Operation.Start, Operation.State, Operation.Retract, Operation.Transfer,Operation.Declare, Operation.BeginKey, Operation.EndKey].map(actionOf);
  assert.equal(new Set(actions).size, actions.length);
  // The uuid crate's layout for ten bytes [0,0,0,0,0,0,0,n,0,0] at time 0: version 7, variant bits, n in byte 13.
  assert.equal(actionOf(Operation.Start), "00000000-0000-7000-8000-000000010000");
  assert.equal(actionOf(Operation.EndKey), "00000000-0000-7000-8000-0000000b0000");
});

test("a leaf is the sha256 of its domain's tag then each field as its tag and bytes", () => {
  // The command domain's tag 0x14, then an absent field (tag 8), a text (tag 6, a 4-byte length, the bytes) and an integer (tag 4, 8 bytes).
  const by_hand = createHash("sha256")
    .update(Uint8Array.of(0x14, 0x08, 0x06, 0, 0, 0, 1, 0x61, 0x04, 0, 0, 0, 0, 0, 0, 0, 7))
    .digest("hex");
  assert.equal(toHex(leaf(Domain.Command, [field.absent(), field.text("a"), field.int(7n)])), by_hand);
  const one = leaf(Domain.Command, [field.text("a"), field.text("b")]);
  const other = leaf(Domain.Command, [field.text("ab")]);
  assert.notEqual(toHex(one), toHex(other), "two lists of fields never give one input");
  assert.notEqual(toHex(leaf(Domain.Command, [field.absent()])), toHex(leaf(Domain.Trigger, [field.absent()])), "a domain's tag is part of the input");
});

test("a key is Ed25519 made by WebCrypto: its signature verifies under its public half only, by Node's own verifier", async () => {
  const key = await OriginKey.generate();
  assert.equal(key.publicBytes.length, 32);
  const message = utf8("a message");
  const signature = key.sign(message);
  assert.equal(signature.length, 64);
  const publicKey = createPublicKey({ key: Buffer.concat([SPKI_PREFIX, key.publicBytes]), format: "der", type: "spki" });
  assert.equal(verify(null, message, publicKey, signature), true);
  assert.equal(verify(null, utf8("another"), publicKey, signature), false);
  const same = OriginKey.fromSecret(key.exportSecret());
  assert.equal(toHex(same.sign(message)), toHex(signature), "Ed25519 signs deterministically (RFC 8032)");
});

test("a key never shows its secret: not as JSON, not inspected", async () => {
  const key = await OriginKey.generate();
  const secret = key.exportSecret();
  for (const shown of [JSON.stringify(key), inspect(key), String(key)]) {
    assert.ok(!shown.includes(toHex(secret)) && !shown.includes(toBase64(secret)), shown);
  }
});

test("a key file is the jowgik command's form, written with mode 0600, and a new one never over another", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sdk-keyfile-"));
  const path = join(dir, "key.json");
  const made = await KeyFile.made();
  writeKeyFile(made, path, "new");
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.throws(() => writeKeyFile(made, path, "new"), (failure: Error & { code?: string }) => failure.code === "EEXIST");
  const held = JSON.parse(readFileSync(path, "utf8")) as { secret: string; public: string; origin: string; id: string; walls: object };
  assert.deepEqual(Object.keys(held).sort(), ["id", "origin", "public", "secret", "walls"]);
  const wall = issueId();
  const place = { organization: wall, origin: made.origin, keyId: made.id, agent: issueId(), action: issueId() };
  made.place(place);
  writeKeyFile(made, path, "again");
  const read = readKeyFile(path);
  assert.deepEqual(read.placeOn(wall), place);
  assert.equal(toHex(read.key.publicBytes), toHex(made.key.publicBytes));
  assert.throws(() => read.placeOn(issueId()), KeyOrganizationUnknown);
  assert.ok(existsSync(path));
});

test("a command calls exactly one operation: none and several are refused by name", () => {
  const empty = emptyContent("nothing");
  assert.throws(() => called(empty), (failure: Error) => failure instanceof NoSingleOperation && failure.used.length === 0);
  const measure = issueId();
  const unit = issueId();
  const both = {
    ...empty,
    declarations: [{ case: "measure" as const, measure }],
    transfers: [{ measure, amount: 1n, from: unit, to: issueId() }],
  };
  assert.deepEqual(used(both), [Operation.Transfer, Operation.Declare]);
  assert.throws(() => called(both), NoSingleOperation);
  assert.equal(called({ ...empty, declarations: [{ case: "measure" as const, measure }] }), Operation.Declare);
  const stated = { attribute: issueId(), value: value.text("x"), stance: "assert" as const };
  assert.equal(called({ ...empty, changes: [{ unit, facts: [stated] }] }), Operation.State);
  assert.equal(called({ ...empty, changes: [{ unit, facts: [{ ...stated, stance: "retract" as const }] }] }), Operation.Retract);
  assert.throws(() => called({ ...empty, changes: [{ unit, facts: [stated, { ...stated, stance: "retract" as const }] }] }), NoSingleOperation);
});

test("a command's hash covers every field: a change of any one is a change of the hash", () => {
  const measure = issueId();
  const base = { ...emptyContent("declares a measure"), declarations: [{ case: "measure" as const, measure }] };
  const same = hash({ ...base });
  assert.equal(toHex(hash(base)), toHex(same));
  assert.notEqual(toHex(hash({ ...base, reason: "declares another measure" })), toHex(same));
  assert.notEqual(toHex(hash({ ...base, transaction: issueId() })), toHex(same));
  assert.notEqual(toHex(hash({ ...base, declarations: [{ case: "measure" as const, measure: issueId() }] })), toHex(same));
});

test("a signed command's bytes hold its claim whole, and the proof is over its hash", async () => {
  const file = await KeyFile.made();
  const wall = issueId();
  const place = { organization: wall, origin: file.origin, keyId: file.id, agent: issueId(), action: issueId() };
  const signer = new Signer(file.key, place);
  const content = { ...emptyContent("declares a measure"), declarations: [{ case: "measure" as const, measure: issueId() }] };
  const received = signer.proveCommand(hash(content), actionOf(Operation.Declare));
  assert.equal(received.claim.action, actionOf(Operation.Declare));
  assert.equal(received.claim.custom.case, "key");
  const bytes = encode(content, received);
  // The first number is the trigger's case (signed by an origin, 1); then the claim's wall, id, origin, agent and action.
  assert.equal(readI64(bytes, 0), 1n);
  assert.equal(toHex(bytes.subarray(8, 24)), wall.split("-").join(""));
  assert.ok(toHex(bytes).includes(toHex(received.signature)));
});

test("the SDK's only runtime dependencies are the two audited Ed25519 and sha256 libraries, pinned exactly, with its lockfile", () => {
  const packageJson = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "package.json"), "utf8")) as { dependencies?: { [name: string]: string }; devDependencies?: { [name: string]: string } };
  assert.deepEqual(Object.keys(packageJson.dependencies === undefined ? {} : packageJson.dependencies).sort(), ["@noble/curves", "@noble/hashes"]);
  for (const [name, version] of [...Object.entries(packageJson.dependencies === undefined ? {} : packageJson.dependencies), ...Object.entries(packageJson.devDependencies === undefined ? {} : packageJson.devDependencies)]) {
    assert.ok(version.charAt(0) >= "0" && version.charAt(0) <= "9", `${name} is pinned exactly, not ${version}`);
  }
  assert.ok(existsSync(join(import.meta.dirname, "..", "..", "package-lock.json")));
});

test("contract version 11: the number of the version, and the numbers the heads and declaring reads ask by", () => {
  assert.equal(CONTRACT_VERSION, 11);
  assert.equal(Asked.Heads, 8);
  assert.equal(Asked.Declaring, 9);
  assert.deepEqual(
    [routes.heads.method, routes.heads.path, routes.kindDeclaring.method, routes.kindDeclaring.path],
    ["GET", "/v1/walls/{wall}/heads/{number}", "GET", "/v1/walls/{wall}/kinds/{kind}/declaring"],
  );
  assert.equal(pathOf(routes.heads, { wall: "w", number: "7" }), "/v1/walls/w/heads/7");
});

test("a numbered read's hash is the leaf of the read tag, what it asks, the wall and the number, so another number or another ask is another hash", () => {
  const wall = issueId();
  assert.deepEqual(readNumberedHash(Asked.Heads, wall, 5n), leaf(Domain.Command, [field.text("jowgik.front.read.1"), field.int(8n), field.id(wall), field.int(5n)]));
  assert.notDeepEqual(readNumberedHash(Asked.Heads, wall, 5n), readNumberedHash(Asked.Heads, wall, 6n));
  assert.notDeepEqual(readNumberedHash(Asked.Heads, wall, 5n), readNumberedHash(Asked.Declaring, wall, 5n));
  assert.notDeepEqual(readNumberedHash(Asked.Heads, wall, 5n), readHash(Asked.Heads, wall));
  assert.notDeepEqual(readNumberedHash(Asked.Heads, wall, 5n), readNamedHash(Asked.Heads, wall, "5"));
});

test("a sealed head's message is the context, the wall's 16 bytes, the number as 8 big-endian bytes and the head, and only the sealer's signature of it holds", async () => {
  const wall = issueId();
  const head = new Uint8Array(32).fill(7);
  const message = headMessage(wall, 258n, head);
  assert.equal(message.length, 76);
  assert.deepEqual(message.subarray(0, 20), utf8("jowgik.sealed-head.1"));
  assert.deepEqual(message.subarray(20, 36), idBytes(wall));
  assert.deepEqual([...message.subarray(36, 44)], [0, 0, 0, 0, 0, 0, 1, 2]);
  assert.deepEqual(message.subarray(44), head);
  const sealer = await OriginKey.generate();
  const signature = sealer.sign(message);
  assert.equal(headHolds(wall, 258n, head, signature, sealer.publicBytes), true);
  assert.equal(headHolds(wall, 259n, head, signature, sealer.publicBytes), false, "another number");
  assert.equal(headHolds(issueId(), 258n, head, signature, sealer.publicBytes), false, "another wall");
  assert.equal(headHolds(wall, 258n, new Uint8Array(32).fill(8), signature, sealer.publicBytes), false, "another head");
  assert.equal(headHolds(wall, 258n, head, signature, (await OriginKey.generate()).publicBytes), false, "another key");
  assert.equal(headHolds(wall, 258n, head, signature.subarray(1), sealer.publicBytes), false, "a signature of 63 bytes");
});

test("a signed head's answer is read by its fields: 32 bytes of head and 64 of signature, any other length and any missing field a wire error", () => {
  const wall = issueId();
  const answer = { wall, number: 3, head: toBase64(new Uint8Array(32).fill(1)), signature: toBase64(new Uint8Array(64).fill(2)) };
  assert.deepEqual(signedHeadOf(new Fields("a head", answer)), { organization: wall, number: 3, head: new Uint8Array(32).fill(1), signature: new Uint8Array(64).fill(2) });
  const refused = (shape: Json, why: string): void => {
    assert.throws(() => signedHeadOf(new Fields("a head", shape)), (failure: Error) => failure instanceof WireError && failure.message.includes(why), why);
  };
  refused({ ...answer, head: toBase64(new Uint8Array(31)) }, "field head is 31 bytes, not 32");
  refused({ ...answer, signature: toBase64(new Uint8Array(63)) }, "field signature is 63 bytes, not 64");
  refused({ wall, number: 3, head: answer.head }, "no field signature");
  refused({ ...answer, number: "3" }, "field number is not a whole number");
});

test("a kind's declaring answer is read whole: the action, the block with or without a previous head, the proof's path and the signature", () => {
  const [wall, transaction, action, trigger, node, attribute] = [issueId(), issueId(), issueId(), issueId(), issueId(), issueId()];
  const hashed = (byte: number): string => toBase64(new Uint8Array(32).fill(byte));
  const answer = {
    wall,
    kind: "Agent",
    version: 1,
    transaction,
    action: { id: action, trigger, node, time: 1700000000000000, kind: "Agent", kind_version: 1, leaf: hashed(1), facts: [{ attribute, value_type: 4, value: toBase64(utf8("active")) }] },
    block: { wall, sequence: 1, wall_root: hashed(2), entries: [{ table: "actions", count: 2, root: hashed(3) }], head: hashed(4) },
    proof: { index: 1, size: 2, path: [hashed(5)] },
    signature: toBase64(new Uint8Array(64).fill(6)),
  };
  const read = kindDeclaringOf(new Fields("a declaring", answer));
  assert.deepEqual(read, {
    organization: wall,
    kind: "Agent",
    version: 1,
    transaction,
    action: { id: action, trigger, node, time: 1700000000000000n, kind: "Agent", kindVersion: 1, leaf: new Uint8Array(32).fill(1), facts: [{ attribute, valueType: 4, value: utf8("active") }] },
    block: { organization: wall, sequence: 1, previous: null, organizationRoot: new Uint8Array(32).fill(2), entries: [{ table: "actions", count: 2, root: new Uint8Array(32).fill(3) }], head: new Uint8Array(32).fill(4) },
    proof: { index: 1, size: 2, path: [new Uint8Array(32).fill(5)] },
    signature: new Uint8Array(64).fill(6),
  });
  const after = kindDeclaringOf(new Fields("a declaring", { ...answer, block: { ...answer.block, sequence: 2, previous: hashed(9) } }));
  assert.deepEqual(after.block.previous, new Uint8Array(32).fill(9));
  assert.throws(() => kindDeclaringOf(new Fields("a declaring", { ...answer, proof: { ...answer.proof, path: [toBase64(new Uint8Array(31))] } })), (failure: Error) => failure instanceof WireError && failure.message.includes("a sibling of path is 31 bytes, not 32"));
  assert.throws(() => kindDeclaringOf(new Fields("a declaring", { ...answer, action: { ...answer.action, leaf: hashed(1).slice(4) } })), WireError);
});

test("the kinds answer of version 5 is read whole: an entity's value, a node's states, counts, pair, duplicate and direction rules and rules, an operation's guards", () => {
  const [state, measure] = [issueId(), issueId()];
  const rule = { left: "the unit's amount", operator: "greater_than_or_equal", right: "amount 0", reads_time: false };
  const base = { class: 1, class_name: "entity", name: "Account", version: 2, transaction: issueId(), carried: "declared", facts: [] };
  const wall = issueId();
  const read = organizationKindsOf(
    new Fields("kinds", {
      wall,
      kinds: [
        { ...base, record: { access: "closed", state, first: "open", steps: [{ from: "open", to: "shut" }], rules: [rule], value: { measures: [measure], owe: "refused", hold: "allowed" } } },
        {
          ...base,
          class: 2,
          class_name: "membership",
          name: "Team",
          node: {
            access: "open",
            state,
            node_states: ["forming", "full"],
            member_states: ["joined"],
            counts: [
              { node_state: "forming", member_state: "joined", per_node: { lowest: 1, highest: 5 }, per_member: { lowest: 0 } },
              { node_state: "full", member_state: "joined", per_node: { lowest: 5, highest: 5 }, per_member: { lowest: 1, highest: 1 } },
            ],
            pairs: "once",
            duplicates: "refused",
            direction: "nested",
            rules: [rule],
          },
        },
        { ...base, class: 3, class_name: "operation", name: "Pay", operation: { parameters: [{ name: "amount", holds: "amount" }], expansion: [{ step: "state", says: "state it" }], guards: [rule] } },
        { ...base, class: 1, name: "Plain", record: { access: "open", state, first: "a", steps: [], rules: [] } },
      ],
    }),
  );
  const [account, team, pay, plain] = read.kinds;
  const guard = { left: "the unit's amount", operator: "greater_than_or_equal", right: "amount 0", readsTime: false };
  assert.deepEqual(account?.record?.value, { measures: [measure], owe: "refused", hold: "allowed" });
  assert.equal(plain?.record?.value, null, "a record that declares no value shows none");
  assert.deepEqual(team?.node, {
    access: "open",
    state,
    nodeStates: ["forming", "full"],
    memberStates: ["joined"],
    counts: [
      { nodeState: "forming", memberState: "joined", perNode: { lowest: 1, highest: 5 }, perMember: { lowest: 0, highest: null } },
      { nodeState: "full", memberState: "joined", perNode: { lowest: 5, highest: 5 }, perMember: { lowest: 1, highest: 1 } },
    ],
    pairs: "once",
    duplicates: "refused",
    direction: "nested",
    rules: [guard],
  });
  assert.deepEqual(pay?.operation?.guards, [guard]);
  assert.equal(read.organization, wall);
});
