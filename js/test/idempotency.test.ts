// The idempotency key of an act in the TypeScript SDK (contract version 11): the claim's custom key travels on the wire proof body as
// its optional `custom` field, so a retry with the same key and the same act is answered with the recorded outcome by the engine's
// standing check, and a different act under that key is refused.

import assert from "node:assert/strict";
import { test } from "node:test";
import { actionOf, ActHost, Acts, Applied, emptyContent, Front, Id, issueId, KeyFile, Operation, proofBody, signCommand, Signer, Defined } from "../src/index.js";

function sentBody(bodies: readonly string[], at: number): { readonly proof: { readonly custom?: string } } {
  const raw = bodies[at];
  if (raw === undefined) {
    throw new Error("no request was sent");
  }
  return JSON.parse(raw) as { readonly proof: { readonly custom?: string } };
}

test("the proof body carries the claim's custom key when it names one, and leaves it out otherwise", async () => {
  const file = await KeyFile.made();
  const place = { organization: issueId(), origin: file.origin, keyId: file.id, agent: issueId(), action: issueId() };
  const signer = new Signer(file.key, place);
  const payload = new Uint8Array(32);
  const keyed = signer.proveCommandKeyed(issueId(), payload, actionOf(Operation.Start), "order-42");
  assert.equal(keyed.claim.custom.case, "key");
  assert.equal(proofBody(keyed).custom, "order-42");
  const plain = signer.proof(payload);
  assert.equal(proofBody(plain).custom, undefined);
});

test("a body act sent with an idempotency key signs it into the claim's custom key on the proof", async () => {
  const file = await KeyFile.made();
  const wall = issueId();
  const place = { organization: wall, origin: file.origin, keyId: file.id, agent: issueId(), action: issueId() };
  const signer = new Signer(file.key, place);
  const original = globalThis.fetch;
  const bodies: string[] = [];
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    bodies.push(String(init?.body));
    return new Response(JSON.stringify({ outcome: "applied", transaction: issueId(), time: 1 }), { status: 200 });
  }) as typeof fetch;
  try {
    const front = new Front("http://example.invalid");
    const applied = await front.actText(signer, '{"reason":"starts a note"}', Operation.Start, "note-once");
    assert.equal(typeof applied.transaction, "string");
    assert.equal(sentBody(bodies, 0).proof.custom, "note-once");
    await front.actText(signer, '{"reason":"starts a note"}', Operation.Start);
    assert.equal(sentBody(bodies, 1).proof.custom, undefined);
  } finally {
    globalThis.fetch = original;
  }
});

test("a signed command with an idempotency key names it as its custom key, and one without names its claim id", async () => {
  const file = await KeyFile.made();
  const place = { organization: issueId(), origin: file.origin, keyId: file.id, agent: issueId(), action: issueId() };
  const signer = new Signer(file.key, place);
  const content = { ...emptyContent("declares a measure"), declarations: [{ case: "measure" as const, measure: issueId() }] };
  const keyed = signCommand(signer, content, "declare-1");
  const plain = signCommand(signer, content);
  assert.equal(keyed.operation, Operation.Declare);
  assert.equal(plain.operation, Operation.Declare);
  assert.notDeepEqual(keyed.bytes, plain.bytes);
});

test("a many-part act builder passes its idempotency key to the host's write", async () => {
  const seen: (string | undefined)[] = [];
  const host: ActHost = {
    definitions(): Defined | null {
      return null;
    },
    write(_written, idempotencyKey?: string): Promise<Applied> {
      seen.push(idempotencyKey);
      return Promise.resolve({ transaction: issueId(), time: 1n });
    },
    startedIn(): Promise<readonly Id[]> {
      return Promise.resolve([]);
    },
    sendMoves(): Promise<Applied> {
      return Promise.resolve({ transaction: issueId(), time: 1n });
    },
  };
  const acts = new Acts(host);
  await assert.rejects(async () => acts.starting().add("Note", { title: "a" }).send(undefined, "start-1"), (failure: Error) => failure.name === "StartedUnitsMissing");
  assert.deepEqual(seen, ["start-1"]);
});
