// A wall founded and a kind declared by the SDK alone (ADR 0005 sections 3 to 5), against a real front: the key is made by WebCrypto, the
// founding act is the SDK's (held equal to the engine's bytes by bytes.test.ts), the kind's body is the SDK's, and the front and the engine
// accept them, run the kind's rules and show it back. No `jowgik` command signs anything here.

import assert from "node:assert/strict";
import { test } from "node:test";
import { creationBody, emptyBody, entityBody, Front, issueId, KeyFile, Signer } from "../src/index.js";
import { front } from "./env.js";
import { portalSigner } from "./support.js";

async function founded(f: Front): Promise<Signer> {
  const portal = await portalSigner(f);
  const issued = await f.issueOrganization(portal, "sandbox");
  const file = await KeyFile.made();
  const place = { organization: issued.organization, origin: file.origin, keyId: file.id, agent: issueId(), action: issueId() };
  const signer = new Signer(file.key, place);
  const answered = await f.createOrganization(portal, issued.organization, creationBody({ place, signer, transaction: issueId(), claim: issueId(), reason: "founds the wall" }));
  assert.ok(answered.keyName.startsWith("sreg_key_test_"), answered.keyName);
  return signer;
}

test("a browser's key founds a wall by the SDK's own founding act, and the wall answers its first agent's key", async () => {
  const f = front();
  const signer = await founded(f);
  const kinds = await f.kinds(signer);
  assert.ok(
    kinds.kinds.some((each) => each.name === "Agent" && each.className === "agent" && each.carried === "declared"),
    "the Agent kind the founding carried is held",
  );
  const started = await f.actBody(signer, { ...emptyBody("starts an agent"), starts: [{ kind: "Agent", version: 1, facts: [{ attribute: "01950000-0000-7000-8000-000000000c01", value: { type: "text", value: "active" }, stance: "assert" }] }] });
  assert.equal((await f.outcome(signer, started.transaction)).outcome, "applied");
});

test("a kind declared by the SDK's body is held, starts a unit, which is read back", async () => {
  const f = front();
  const signer = await founded(f);
  const [state, title] = [issueId(), issueId()];
  const text = { type: "text" as const, shortest: 0, longest: 100, format: ["digit" as const, "letter" as const, "space" as const, "punctuation" as const], choices: "any" as const };
  const body = entityBody({ access: "open", facets: { state, first: "open", attributes: [{ attribute: title, mark: "not_sensitive" }], steps: [{ from: "open", to: "closed" }] }, mark: "not_sensitive", valued: "undeclared" });
  const declared = await f.actBody(signer, {
    ...emptyBody("declares the Ledger kind"),
    declarations: [{ fact: { attribute: state, limits: text, required: true } }, { fact: { attribute: title, limits: text, required: false } }],
    kinds_declared: [{ class: 1, name: "Ledger", version: 1, body: [...body] }],
  });
  assert.equal((await f.outcome(signer, declared.transaction)).outcome, "applied");
  const held = (await f.kinds(signer)).kinds.find((each) => each.name === "Ledger");
  assert.ok(held !== undefined && held.className === "entity" && held.version === 1 && held.record !== null, "the Ledger kind is held as an entity at version 1");
  assert.deepEqual(held.record === null ? null : held.record.steps, [{ from: "open", to: "closed" }]);
  const started = await f.actBody(signer, {
    ...emptyBody("starts a ledger"),
    starts: [{ kind: "Ledger", version: 1, facts: [{ attribute: state, value: { type: "text", value: "open" }, stance: "assert" }, { attribute: title, value: { type: "text", value: "March" }, stance: "assert" }] }],
  });
  const units = await f.unitsOf(signer, "Ledger");
  const unit = units.units.find((each) => each.transaction === started.transaction);
  assert.ok(unit !== undefined, "the unit is listed under its kind");
  const facts = await f.readFacts(signer, unit.unit);
  assert.ok(facts.facts.some((each) => each.attribute === title && each.value.type === "text" && each.value.text === "March"), "its title is read back");
});
