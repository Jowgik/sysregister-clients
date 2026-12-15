// The signed read of the Sreg client (`POST /v1/walls/{wall}/reads`) against a scripted fetch: `facts` posts the unit and a proof
// over `readHash(Asked.Facts, unit)` signed on the environment wall, reads each fact's value by its type, and answers a refusal as a
// `SregRefusal` and an answer that lacks a field as a `WireError`.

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
  SECRET_PREFIX,
  sreg,
  Sreg,
  SregRefusal,
  toBase64,
  UnitFacts,
  utf8,
  WireError,
} from "../src/index.js";

const SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

interface Seen {
  readonly method: string;
  readonly path: string;
  readonly body: string;
}

function json(status: number, body: object): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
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
  if (claim.agent !== agent) {
    return false;
  }
  const publicKey = createPublicKey({ key: Buffer.concat([SPKI_PREFIX, key.key.publicBytes]), format: "der", type: "spki" });
  return verify(null, message(claim, proof.text("key") as Id), publicKey, fromBase64(proof.text("signature")));
}

/** The error a read failed with; a read that was answered fails the test. */
async function failureOf(attempt: Promise<UnitFacts>): Promise<Error> {
  try {
    await attempt;
  } catch (failure) {
    if (failure instanceof Error) {
      return failure;
    }
    throw failure;
  }
  throw new Error("the read was answered, not refused");
}

/** A client whose key is `file`, its environment wall `wall` with agent `agent`, against a front that answers the read with `answer`. */
function scripted(file: KeyFile, wall: Id, agent: Id, calls: Seen[], answer: () => Response): Sreg {
  const project = issueId();
  const secretBytes = Uint8Array.from([...file.key.exportSecret(), ...idBytes(project), ...idBytes(file.origin), ...idBytes(file.id)]);
  const secretText = `${SECRET_PREFIX}${toBase64(secretBytes).split("+").join("-").split("/").join("_").split("=").join("")}`;
  const place = {
    key: file.id,
    name: keyNameOf("sandbox", file.id),
    environment: "sandbox",
    origin: file.origin,
    project: { wall: project, agent: issueId() },
    environment_wall: { wall, agent },
  };
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method === undefined ? "GET" : init.method;
    calls.push({ method, path: url.pathname, body: typeof init?.body === "string" ? init.body : "" });
    if (method === "GET" && url.pathname === `/v1/keys/${file.id}/place`) {
      return json(200, place);
    }
    if (method === "POST" && url.pathname === `/v1/walls/${wall}/reads`) {
      return answer();
    }
    return json(404, { code: "JG0404" });
  }) as typeof fetch;
  return sreg({ url: "http://front.test", secretKey: secretText });
}

test("Sreg.facts posts the unit and a proof over Asked.Facts on the environment wall and reads each fact by its type", async () => {
  const file = await KeyFile.made();
  const wall = issueId();
  const agent = issueId();
  const unit = issueId();
  const status = issueId();
  const price = issueId();
  const stated = issueId();
  const retracted = issueId();
  const answer = {
    unit,
    facts: [
      { attribute: status, type: 4, value: toBase64(utf8("draft")), stance: 1, transaction: stated },
      { attribute: price, type: 2, value: toBase64(Uint8Array.from([0, 0, 0, 0, 0, 0, 1, 244])), stance: 1, transaction: stated },
      { attribute: status, type: 4, value: toBase64(utf8("draft")), stance: 2, transaction: retracted },
    ],
  };
  const calls: Seen[] = [];
  const original = globalThis.fetch;
  try {
    const db = scripted(file, wall, agent, calls, () => json(200, answer));
    const read = await db.facts(unit);

    assert.deepEqual(
      calls.map((each) => `${each.method} ${each.path}`),
      [`GET /v1/keys/${file.id}/place`, `POST /v1/walls/${wall}/reads`],
    );
    const posted = calls[1];
    if (posted === undefined) {
      throw new Error("the read was not posted");
    }
    const sent = new Fields("read body", parseJson(posted.body));
    assert.equal(sent.text("unit"), unit);
    assert.ok(proves(file, wall, agent, sent.object("proof"), readHash(Asked.Facts, unit)), "facts signs Asked.Facts over the unit on the environment wall");
    assert.equal(proves(file, wall, agent, sent.object("proof"), readHash(Asked.Facts, status)), false, "the proof is of this unit only");

    assert.deepEqual(read, {
      unit,
      facts: [
        { attribute: status, value: { type: "text", text: "draft" }, stance: "assert", transaction: stated },
        { attribute: price, value: { type: "amount", minor: 500n }, stance: "assert", transaction: stated },
        { attribute: status, value: { type: "text", text: "draft" }, stance: "retract", transaction: retracted },
      ],
    });
  } finally {
    globalThis.fetch = original;
  }
});

test("Sreg.facts answers the front's refusal as a SregRefusal with its code and status", async () => {
  const file = await KeyFile.made();
  const calls: Seen[] = [];
  const original = globalThis.fetch;
  try {
    const db = scripted(file, issueId(), issueId(), calls, () => json(403, { code: "JG411" }));
    const failure = await failureOf(db.facts(issueId()));
    assert.ok(failure instanceof SregRefusal, failure.message);
    assert.equal(`${failure.code} ${failure.status} ${failure.came.case}`, "JG411 403 front");
  } finally {
    globalThis.fetch = original;
  }
});

test("Sreg.facts answers a fact that lacks its transaction as a WireError", async () => {
  const file = await KeyFile.made();
  const unit = issueId();
  const calls: Seen[] = [];
  const original = globalThis.fetch;
  try {
    const lacking = { unit, facts: [{ attribute: issueId(), type: 4, value: toBase64(utf8("draft")), stance: 1 }] };
    const db = scripted(file, issueId(), issueId(), calls, () => json(200, lacking));
    const failure = await failureOf(db.facts(unit));
    assert.ok(failure instanceof WireError, failure.message);
  } finally {
    globalThis.fetch = original;
  }
});
