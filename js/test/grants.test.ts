// Grants after founding, a second agent, a revoke and a key rotation in the command's own bytes and hash (ADR 0009, ADR 0005).
// The expected hash and bytes come from crates/engine/src/command.rs (`Command::hash`, `Command::encode`), command/bytes.rs and
// node/link.rs (`Beginning::derived`), field for field: the fixed inputs make the bytes reproducible.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  actionOf,
  agentKeyBeginContent,
  agentKeyEndContent,
  agentStartContent,
  Agents,
  begunNodeId,
  called,
  CommandHost,
  encode,
  grantContent,
  grantRevokeContent,
  GrantWithoutHolder,
  Grants,
  hash,
  NoSingleOperation,
  Operation,
  OriginKey,
  parseId,
  Signer,
  toHex,
} from "../src/index.js";

const mid = (n: number): string => `01950000-0000-7000-8000-${n.toString(16).padStart(12, "0")}`;
const WALL = parseId(mid(1));
const ORIGIN = parseId(mid(2));
const SIGNER_KEY = parseId(mid(3));
const SIGNER_AGENT = parseId(mid(4));
const SIGNER_ACTION = parseId(mid(5));
const CLAIM = parseId(mid(6));
const TX_GRANT = parseId(mid(0x10));
const HOLDER1 = parseId(mid(0x11));
const HOLDER2 = parseId(mid(0x12));
const TX_AGENT = parseId(mid(0x20));
const NEW_AGENT = parseId(mid(0x21));
const NEW_KEY_ORIGIN = parseId(mid(0x22));
const NEW_KEY_ID = parseId(mid(0x23));
const TX_REVOKE = parseId(mid(0x30));
const TX_ROTATE = parseId(mid(0x40));
const OLD_KEY = parseId(mid(0x41));
const ROTATE_ORIGIN = parseId(mid(0x42));
const ROTATE_KEY = parseId(mid(0x43));
const SIGN_SEED = Uint8Array.from({ length: 32 }, (_each, at) => at);
const PUB1 = Uint8Array.from({ length: 32 }, (_each, at) => at + 1);
const PUB2 = Uint8Array.from({ length: 32 }, (_each, at) => at + 33);
const GRANT_NODE = parseId("01950000-0000-749e-8fc7-cd2dec77d8cc");

const signer = new Signer(OriginKey.fromSecret(SIGN_SEED), { organization: WALL, origin: ORIGIN, keyId: SIGNER_KEY, agent: SIGNER_AGENT, action: SIGNER_ACTION });

function encoded(content: Parameters<typeof hash>[0], action: Operation): { readonly hash: string; readonly bytes: string } {
  const hashed = hash(content);
  const received = signer.proveCommandUnder(CLAIM, hashed, actionOf(action));
  return { hash: toHex(hashed), bytes: toHex(encode(content, received)) };
}

test("a grant after founding begins one grant node with the open scope and calls Grant", () => {
  const { content, node } = grantContent(WALL, TX_GRANT, "creates a Start grant for Alice and Bob", Operation.Start, [HOLDER1, HOLDER2]);
  assert.equal(node, GRANT_NODE);
  assert.equal(node, begunNodeId(WALL, TX_GRANT, 0));
  assert.equal(called(content), Operation.Grant);
  assert.deepEqual(encoded(content, Operation.Grant), {
    hash: "4862347b9523c23842ad1bae4f22aa1c440c172100726ecda37b0a9d4843149e",
    bytes:
      "000000000000000101950000000070008000000000000001019500000000700080000000000000060195000000007000800000000000000201950000000070008000000000000004000000000000700080000000000c00004862347b9523c23842ad1bae4f22aa1c440c172100726ecda37b0a9d4843149e0000000000000002000000000000002430313935303030302d303030302d373030302d383030302d30303030303030303030303601950000000070008000000000000003ec303300f632ab69a5011d983aba7d40f568788b61d7659a051862e4a0703878de9b7a63004420de93a03f14ffade624d4578a0166d4b0cd49287337383dc10c000000000000000000000000000000010000000000000000019500000000700080000000000000100000000000000027637265617465732061205374617274206772616e7420666f7220416c69636520616e6420426f620000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001019500000000700080000000000000010195000000007000800000000000001000000000000000000000000000000002000000000000000101950000000070008000000000000011000000000000000101950000000070008000000000000012000000000000000000000000000000056772616e74000000000000000100000000000000020000000000000001000000000000000800000000000000000000000000000001000000000000000100000000000000000000000000000001",
  });
  assert.throws(() => grantContent(WALL, TX_GRANT, "no holder", Operation.Start, []), GrantWithoutHolder);
});

test("an agent start with its key begin encodes the Agent start and the keying, and the engine allows one operation per act", () => {
  const start = agentStartContent(TX_AGENT, "starts an agent and begins its key", NEW_AGENT);
  const keyed = agentKeyBeginContent(TX_AGENT, "starts an agent and begins its key", { origin: NEW_KEY_ORIGIN, id: NEW_KEY_ID, agent: NEW_AGENT, publicBytes: PUB1 });
  assert.equal(called(start), Operation.Start);
  assert.equal(called(keyed), Operation.BeginKey);
  const combined = { ...start, keyings: keyed.keyings };
  assert.throws(() => called(combined), NoSingleOperation);
  assert.deepEqual(encoded(combined, Operation.Start), {
    hash: "e432e736643fce65a4485a3fea037b937b993c8b65d9a763af01d7f4262351aa",
    bytes:
      "00000000000000010195000000007000800000000000000101950000000070008000000000000006019500000000700080000000000000020195000000007000800000000000000400000000000070008000000000010000e432e736643fce65a4485a3fea037b937b993c8b65d9a763af01d7f4262351aa0000000000000002000000000000002430313935303030302d303030302d373030302d383030302d30303030303030303030303601950000000070008000000000000003f03c67f844c8b5a80de86b7152ddecd5208b03e9484ecb9efbf26b4908c4f14f154e5a9c6210f123bcf6c8bea286ab3948fb9e4f8ec42d4e3602838652624a0400000000000000000000000000000001000000000000000001950000000070008000000000000020000000000000002273746172747320616e206167656e7420616e6420626567696e7320697473206b657900000000000000000000000000000001019500000000700080000000000000210000000000000002000000000000000200000000000000054167656e7400000000000000010000000000000001000000000000000101950000000070008000000000000c0100000000000000040000000000000006616374697665000000000000000101950000000070008000000000000c01000000000000000000000000000000000000000000000000000000000000000100000000000000010195000000007000800000000000002201950000000070008000000000000023019500000000700080000000000000210102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f2000000000000000000000000000000000000000000000000000000000000000000000000000000001000000000000000100000000000000000000000000000001",
  });
});

test("a grant revoke leaves the agent unit from the grant node as a leave step", () => {
  const content = grantRevokeContent(TX_REVOKE, "revokes the grant", HOLDER1, GRANT_NODE);
  assert.equal(called(content), Operation.Leave);
  assert.deepEqual(encoded(content, Operation.Leave), {
    hash: "5bfa9e745e6ed2c81bd87efeacacfb23956b5767fdeb79839b801269b7d2bc6e",
    bytes:
      "000000000000000101950000000070008000000000000001019500000000700080000000000000060195000000007000800000000000000201950000000070008000000000000004000000000000700080000000000500005bfa9e745e6ed2c81bd87efeacacfb23956b5767fdeb79839b801269b7d2bc6e0000000000000002000000000000002430313935303030302d303030302d373030302d383030302d30303030303030303030303601950000000070008000000000000003af87048995bfdc2e5f584d908757e8938df9afa6588323d2746508d06273831677d4e76df3ef1d0b7ece0710f4c90e3beb84b0de7555d76c9acd442c8af5bf0a0000000000000000000000000000000100000000000000000195000000007000800000000000003000000000000000117265766f6b657320746865206772616e74000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001000000000000000101950000000070008000000000000011019500000000749e8fc7cd2dec77d8cc000000000000000200000000000000000000000000000001000000000000000100000000000000000000000000000001",
  });
});

test("a key rotation encodes end key then begin key, and both keys in one content are two operations", () => {
  const end = agentKeyEndContent(TX_ROTATE, "rotates the agent's key", OLD_KEY);
  const begin = agentKeyBeginContent(TX_ROTATE, "rotates the agent's key", { origin: ROTATE_ORIGIN, id: ROTATE_KEY, agent: NEW_AGENT, publicBytes: PUB2 });
  assert.equal(called(end), Operation.EndKey);
  assert.equal(called(begin), Operation.BeginKey);
  const combined = { ...end, keyings: [...end.keyings, ...begin.keyings] };
  assert.throws(() => called(combined), NoSingleOperation);
  assert.deepEqual(encoded(combined, Operation.EndKey), {
    hash: "e01d959c98d659ec7c84f93086f223b2e4bdca6108d1d488d5772f42afb19f3e",
    bytes:
      "000000000000000101950000000070008000000000000001019500000000700080000000000000060195000000007000800000000000000201950000000070008000000000000004000000000000700080000000000b0000e01d959c98d659ec7c84f93086f223b2e4bdca6108d1d488d5772f42afb19f3e0000000000000002000000000000002430313935303030302d303030302d373030302d383030302d303030303030303030303036019500000000700080000000000000034aa510a089a8bc3eab73f28554ed11a63434ed932ca5e997be84ec850e218fc04cfed45d27636e12c38e089a1c33f75a95c2386f0fe231270da2a75bfbe52b01000000000000000000000000000000010000000000000000019500000000700080000000000000400000000000000017726f746174657320746865206167656e742773206b657900000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000200000000000000020195000000007000800000000000004100000000000000010195000000007000800000000000004201950000000070008000000000000043019500000000700080000000000000212122232425262728292a2b2c2d2e2f303132333435363738393a3b3c3d3e3f4000000000000000000000000000000000000000000000000000000000000000000000000000000001000000000000000100000000000000000000000000000001",
  });
});

test("the grant and agent builders send signed commands and return the grant node and the new key", async () => {
  const sent: Parameters<typeof hash>[0][] = [];
  const host: CommandHost = {
    signer: async () => signer,
    act: async (_signer, content) => {
      sent.push(content);
      return { transaction: content.transaction, time: BigInt(sent.length) };
    },
  };
  const grants = new Grants(host);
  const made = await grants.create(Operation.State, [HOLDER1]);
  assert.equal(made.node, begunNodeId(WALL, made.transaction, 0));
  assert.equal(called(sent[0] as Parameters<typeof called>[0]), Operation.Grant);
  await grants.revoke(HOLDER1, made.node);
  assert.equal(called(sent[1] as Parameters<typeof called>[0]), Operation.Leave);

  const agents = new Agents(host);
  const started = await agents.start();
  assert.equal(started.unit, started.key.agent);
  assert.equal(started.key.secret.length, 32);
  assert.equal(started.key.publicBytes.length, 32);
  assert.equal(called(sent[2] as Parameters<typeof called>[0]), Operation.Start);
  assert.equal(called(sent[3] as Parameters<typeof called>[0]), Operation.BeginKey);
  assert.equal(started.keyTransaction, sent[3]?.transaction);

  const rotated = await agents.rotate(started.unit, started.key.id);
  assert.equal(rotated.ended, started.key.id);
  assert.equal(rotated.key.agent, started.unit);
  assert.equal(rotated.key.id !== started.key.id, true);
  assert.equal(called(sent[4] as Parameters<typeof called>[0]), Operation.BeginKey);
  assert.equal(called(sent[5] as Parameters<typeof called>[0]), Operation.EndKey);
});
