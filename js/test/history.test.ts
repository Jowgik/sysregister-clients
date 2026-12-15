// The history reads of the Sreg client against a scripted fetch: outcome, replay, head, versions and declaring each call their Front method
// with the environment wall's signer, sign the read hash the contract gives the route, and read the answer's fields.

import assert from "node:assert/strict";
import { createPublicKey, verify } from "node:crypto";
import { test } from "node:test";
import {
  Asked,
  Claim,
  Fields,
  fromBase64,
  Id,
  idBytes,
  issueId,
  KeyFile,
  keyNameOf,
  message,
  parseJson,
  readHash,
  readNamedHash,
  readNumberedHash,
  SECRET_PREFIX,
  sreg,
  toBase64,
  utf8,
} from "../src/index.js";

const SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

interface Seen {
  readonly method: string;
  readonly url: string;
  readonly path: string;
  readonly proof: string | undefined;
}

function failed(why: string): never {
  throw new Error(why);
}

/** The answer for an unexpected path, so a wrong URL fails in the call rather than the test's own script. */
function missing(): Response {
  return new Response(JSON.stringify({ code: "JG0404" }), { status: 404, headers: { "content-type": "application/json" } });
}

function ok(body: object): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

/** Whether `proof` is the key's signature over a claim on `organization`, by `agent`, that asks `hash`. */
function proves(key: KeyFile, organization: Id, agent: Id, proof: Fields, hash: Uint8Array): boolean {
  const claim: Claim = {
    organization,
    id: proof.text("id") as Id,
    origin: proof.text("origin") as Id,
    agent: proof.text("agent") as Id,
    action: proof.text("action") as Id,
    payload: hash,
    custom: { case: "absent" },
  };
  if (claim.organization !== organization || claim.agent !== agent) {
    return false;
  }
  const publicKey = createPublicKey({ key: Buffer.concat([SPKI_PREFIX, key.key.publicBytes]), format: "der", type: "spki" });
  return verify(null, message(claim, proof.text("key") as Id), publicKey, fromBase64(proof.text("signature")));
}

test("the Sreg history calls sign the read hash of each route on the environment wall and read the answer", async () => {
  const file = await KeyFile.made();
  const project = issueId();
  const wall = issueId();
  const envAgent = issueId();
  const transaction = issueId();
  const trigger = issueId();
  const action = issueId();
  const unit = issueId();
  const attribute = issueId();
  const node = issueId();
  const sibling = new Uint8Array(32).fill(5);
  const kind = "Order Item";
  const secretBytes = Uint8Array.from([...file.key.exportSecret(), ...idBytes(project), ...idBytes(file.origin), ...idBytes(file.id)]);
  const secretText = `${SECRET_PREFIX}${toBase64(secretBytes).split("+").join("-").split("/").join("_").split("=").join("")}`;
  const place = {
    key: file.id,
    name: keyNameOf("sandbox", file.id),
    environment: "sandbox",
    origin: file.origin,
    project: { wall: project, agent: issueId() },
    environment_wall: { wall, agent: envAgent },
  };
  const outcomeAnswer = {
    transaction,
    outcome: "applied",
    code: null,
    reason: "starts a Note",
    time: 1700000000000000,
    trigger,
    agent: envAgent,
    action,
  };
  const replayAnswer = {
    wall,
    acts: 3,
    findings: [{ act: action, sequence: 2, difference: { case: "no_act" } }],
  };
  const headAnswer = { wall, number: 5, head: toBase64(new Uint8Array(32).fill(1)), signature: toBase64(new Uint8Array(64).fill(2)) };
  const versionsAnswer = {
    unit,
    kind: "Note",
    kind_version: 2,
    versions: [
      {
        version: 1,
        transaction,
        time: 1700000000000000,
        facts: [{ name: "status", attribute, value_type: 4, value: toBase64(utf8("draft")), stance: 1, line: 1 }],
      },
    ],
  };
  const declaringAnswer = {
    wall,
    kind,
    version: 1,
    transaction,
    action: {
      id: action,
      trigger,
      node,
      time: 1700000000000000,
      kind,
      kind_version: 1,
      leaf: toBase64(new Uint8Array(32).fill(1)),
      facts: [{ attribute, value_type: 4, value: toBase64(utf8("active")) }],
    },
    block: {
      wall,
      sequence: 1,
      wall_root: toBase64(new Uint8Array(32).fill(2)),
      entries: [{ table: "actions", count: 1, root: toBase64(new Uint8Array(32).fill(3)) }],
      head: toBase64(new Uint8Array(32).fill(4)),
    },
    proof: { index: 0, size: 1, path: [toBase64(sibling)] },
    signature: toBase64(new Uint8Array(64).fill(6)),
    encoded: toBase64(utf8("sealed")),
  };
  const calls: Seen[] = [];
  const original = globalThis.fetch;
  try {
    globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = new URL(String(input));
      const method = init?.method === undefined ? "GET" : init.method;
      const headers = init?.headers as { readonly [name: string]: string } | undefined;
      calls.push({ method, url: String(input), path: url.pathname, proof: headers?.["jowgik-proof"] });
      if (method === "GET" && url.pathname === `/v1/keys/${file.id}/place`) {
        return ok(place);
      }
      if (method === "GET" && url.pathname === `/v1/walls/${wall}/outcomes/${transaction}`) {
        return ok(outcomeAnswer);
      }
      if (method === "GET" && url.pathname === `/v1/walls/${wall}/replay`) {
        return ok(replayAnswer);
      }
      if (method === "GET" && url.pathname === `/v1/walls/${wall}/heads/5`) {
        return ok(headAnswer);
      }
      if (method === "GET" && url.pathname === `/v1/walls/${wall}/units/${unit}/versions`) {
        return ok(versionsAnswer);
      }
      if (method === "GET" && url.pathname === `/v1/walls/${wall}/kinds/${encodeURIComponent(kind)}/declaring`) {
        return ok(declaringAnswer);
      }
      return missing();
    }) as typeof fetch;

    const db = sreg({ url: "http://front.test", secretKey: secretText });
    const outcome = await db.outcome(transaction);
    const replay = await db.replay();
    const head = await db.head(5n);
    const versions = await db.versions(unit);
    const declaring = await db.declaring(kind);

    assert.deepEqual(
      calls.map((each) => `${each.method} ${each.path}`),
      [
        `GET /v1/keys/${file.id}/place`,
        `GET /v1/walls/${wall}/outcomes/${transaction}`,
        `GET /v1/walls/${wall}/replay`,
        `GET /v1/walls/${wall}/heads/5`,
        `GET /v1/walls/${wall}/units/${unit}/versions`,
        `GET /v1/walls/${wall}/kinds/${encodeURIComponent(kind)}/declaring`,
      ],
    );
    const proofAt = (at: number): Fields => {
      const seen = calls[at];
      if (seen === undefined || seen.proof === undefined) {
        return failed(`call ${at} carried no proof`);
      }
      return new Fields(`call ${at}`, parseJson(seen.proof));
    };
    assert.ok(proves(file, wall, envAgent, proofAt(1), readHash(Asked.Outcome, transaction)), "outcome signs Asked.Outcome over the transaction");
    assert.ok(proves(file, wall, envAgent, proofAt(2), readHash(Asked.Replay, wall)), "replay signs Asked.Replay over the wall");
    assert.ok(proves(file, wall, envAgent, proofAt(3), readNumberedHash(Asked.Heads, wall, 5n)), "head signs Asked.Heads over the wall and number");
    assert.ok(proves(file, wall, envAgent, proofAt(4), readHash(Asked.Versions, unit)), "versions signs Asked.Versions over the unit");
    assert.ok(proves(file, wall, envAgent, proofAt(5), readNamedHash(Asked.Declaring, wall, kind)), "declaring signs Asked.Declaring over the wall and kind");

    assert.deepEqual(outcome, {
      transaction,
      outcome: "applied",
      code: null,
      reason: "starts a Note",
      time: 1700000000000000n,
      trigger,
      agent: envAgent,
      action,
    });
    assert.deepEqual(replay, { organization: wall, acts: 3, findings: [{ act: action, sequence: 2, difference: { case: "no_act" } }] });
    assert.equal(head.organization, wall);
    assert.equal(head.number, 5);
    assert.deepEqual([...head.head], [...new Array(32).fill(1)]);
    assert.deepEqual([...head.signature], [...new Array(64).fill(2)]);
    assert.equal(versions.unit, unit);
    assert.equal(versions.kind, "Note");
    assert.equal(versions.kindVersion, 2);
    assert.equal(versions.versions[0]?.version, 1);
    assert.equal(versions.versions[0]?.transaction, transaction);
    assert.equal(versions.versions[0]?.time, 1700000000000000n);
    assert.deepEqual(versions.versions[0]?.facts, [{ attribute, value: { type: "text", text: "draft" }, stance: "assert", line: 1 }]);
    assert.equal(declaring.organization, wall);
    assert.equal(declaring.kind, kind);
    assert.equal(declaring.version, 1);
    assert.equal(declaring.transaction, transaction);
    assert.equal(declaring.action.id, action);
    assert.equal(declaring.action.trigger, trigger);
    assert.equal(declaring.action.node, node);
    assert.equal(declaring.action.time, 1700000000000000n);
    assert.equal(declaring.action.kind, kind);
    assert.equal(declaring.action.kindVersion, 1);
    assert.deepEqual([...declaring.action.leaf], [...new Array(32).fill(1)]);
    assert.deepEqual(declaring.action.facts, [{ attribute, valueType: 4, value: utf8("active") }]);
    assert.equal(declaring.block.organization, wall);
    assert.equal(declaring.block.sequence, 1);
    assert.equal(declaring.block.previous, null);
    assert.deepEqual([...declaring.block.organizationRoot], [...new Array(32).fill(2)]);
    assert.deepEqual(declaring.block.entries, [{ table: "actions", count: 1, root: new Uint8Array(32).fill(3) }]);
    assert.deepEqual([...declaring.block.head], [...new Array(32).fill(4)]);
    assert.deepEqual(declaring.proof, { index: 0, size: 1, path: [sibling] });
    assert.deepEqual([...declaring.signature], [...new Array(64).fill(6)]);
  } finally {
    globalThis.fetch = original;
  }
});
