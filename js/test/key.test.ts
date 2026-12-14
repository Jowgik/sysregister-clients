// The secret key against a real front (ADR 0005 sections 4 and 5; founder, 2026-11-27: "we take supbase key model"): a product the front makes
// shows each environment's secret once, in the reply of its creation; the SDK parses it, signs the place read as the front checks it (`Asked::Place`,
// number 13), and the front answers where the key signs. No secret is printed: a failed check names fields and statuses, never the reply.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  EnvironmentWallNotFounded,
  factorProof,
  Fields,
  issueId,
  sreg,
  SregRefusal,
  OriginKey,
  parseJson,
  PROOF_HEADER,
  proofBody,
  requestHash,
  SecretKey,
  Signer,
  utf8,
} from "../src/index.js";
import { front, need } from "./env.js";
import { readKeyFile } from "./support.js";

const TARGET = "/v1/platform/products";

test("a product the front makes shows each secret once; the SDK reads it, and the front answers where the key signs, refusing a proof of another key", async () => {
  const f = front();
  const ids = await f.platform();
  const portalFile = readKeyFile(need("JOWGIK_PORTAL_KEY_FILE"));
  const portal = new Signer(portalFile.key, { organization: ids.organization, origin: ids.origin, keyId: ids.key, agent: ids.agent, action: ids.action });
  const started = await f.startDeveloper(portal, { account: `account-${issueId()}`, organization: "Acme" });
  const project = (await f.issueOrganization(portal, "live")).organization;
  const factor = factorProof(portal, project, BigInt(Date.now()) * 1000n - 1_000_000n);
  const body = JSON.stringify({
    developer: started.developer,
    organization: started.organization,
    name: "Notes",
    project: { wall: project },
    second_factor: { at: Number(factor.at), proof: proofBody(factor.proof) },
  });
  const header = JSON.stringify(proofBody(portal.proof(requestHash("POST", TARGET, utf8(body)))));
  const reply = await fetch(`${need("JOWGIK_FRONT_URL")}${TARGET}`, { method: "POST", headers: { "content-type": "application/json", [PROOF_HEADER]: header }, body });
  const text = await reply.text();
  assert.equal(reply.status, 200, "the front makes the product");
  const keys = new Fields("the creation", parseJson(text)).object("keys");
  for (const which of ["sandbox", "production"] as const) {
    const shown = keys.object(which);
    const secret = SecretKey.parse(shown.text("secret"));
    assert.equal(secret.wall, project);
    assert.equal(secret.id, shown.text("key"));
    const asker = secret.signer(secret.wall, issueId(), issueId());
    const place = await f.place(asker, secret);
    assert.equal(place.name, shown.text("name"));
    assert.equal(place.environment, which);
    assert.equal(place.project.wall, project);
    assert.equal(place.environmentWall, null, "no environment wall is founded under the project yet");
    const db = sreg({ url: need("JOWGIK_FRONT_URL"), secretKey: shown.text("secret") });
    await assert.rejects(db.kind("Note").list(), EnvironmentWallNotFounded);
    const forged = new Signer(await OriginKey.generate(), asker.place);
    await assert.rejects(f.place(forged, secret), SregRefusal);
  }
});
