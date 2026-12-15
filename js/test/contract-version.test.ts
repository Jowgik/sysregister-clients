// The SDK's one contract version, held against the version the product's `GET /v1/contract` answers: a product serving another version is a
// `ContractVersionMismatch` naming both, and no front is needed to hold it (the answer is the fetch's).

import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTRACT_VERSION, ContractVersionMismatch, contractVersionHeld, DEVELOPER_CONTRACT_VERSION, Front } from "../src/index.js";

/** Runs `body` with every fetch answered by `version` as the contract's version, and gives back the URLs asked. */
async function servedVersion(version: number, body: (front: Front) => Promise<void>): Promise<readonly string[]> {
  const original = globalThis.fetch;
  const seen: string[] = [];
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
    seen.push(String(input));
    return new Response(JSON.stringify({ version, routes: [], proof: {} }), { status: 200 });
  }) as typeof fetch;
  try {
    await body(new Front("http://example.invalid"));
  } finally {
    globalThis.fetch = original;
  }
  return seen;
}

test("the developer layer's contract version is the SDK's one version", () => {
  assert.equal(DEVELOPER_CONTRACT_VERSION, CONTRACT_VERSION);
});

test("a served version equal to the SDK's is held, and any other is a ContractVersionMismatch naming both", () => {
  assert.equal(contractVersionHeld(CONTRACT_VERSION), CONTRACT_VERSION);
  for (const served of [CONTRACT_VERSION - 1, CONTRACT_VERSION + 1]) {
    assert.throws(
      () => contractVersionHeld(served),
      (failure: Error) => failure instanceof ContractVersionMismatch && failure.held === CONTRACT_VERSION && failure.served === served && failure.message.includes(String(served)),
    );
  }
});

test("the checked contract read answers the contract when the product serves the SDK's version, from one read of GET /v1/contract", async () => {
  const seen = await servedVersion(CONTRACT_VERSION, async (front) => {
    const contract = await front.checkedContract();
    assert.equal(contract.version, CONTRACT_VERSION);
  });
  assert.deepEqual(seen, ["http://example.invalid/v1/contract"]);
});

test("the checked contract read refuses a product serving another version with a ContractVersionMismatch", async () => {
  for (const served of [CONTRACT_VERSION - 1, CONTRACT_VERSION + 1]) {
    await servedVersion(served, async (front) => {
      await assert.rejects(front.checkedContract(), (failure: Error) => failure instanceof ContractVersionMismatch && failure.held === CONTRACT_VERSION && failure.served === served);
    });
  }
});
