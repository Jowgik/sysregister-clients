// The byte check (ADR 0005 sections 4 and 5): the bytes the SDK writes for a wall's founding act and for each kind class's stored body
// equal, byte for byte, the bytes the engine's own encoder wrote for the same input. crates/cli/tests/bytes.rs writes them at test
// time to the folder JOWGIK_BYTES_DIR names (sdk/typescript/scripts/test.sh runs it before this); nothing here is a typed expectation.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  agentBody,
  Count,
  Effect,
  entityBody,
  FactTypeName,
  Fields,
  creationBytes,
  fromBase64,
  Id,
  Json,
  membershipBody,
  operationBody,
  OperationParameter,
  OperationStep,
  OriginKey,
  parseId,
  parseJson,
  Sensitivity,
  Signer,
  toHex,
  transactionBody,
  TriggerCall,
  triggerBody,
  TriggerOrigin,
  WireError,
} from "../src/index.js";
import { need } from "./env.js";

function written(name: string): Json {
  return parseJson(readFileSync(join(need("JOWGIK_BYTES_DIR"), name), "utf8"));
}

/** The first byte at which two byte strings differ, named, so a mismatch says where. */
function sameBytes(made: Uint8Array, wanted: Uint8Array, what: string): void {
  const at = made.findIndex((byte, index) => byte !== wanted[index]);
  assert.ok(
    made.length === wanted.length && at === -1,
    `${what}: the SDK wrote ${made.length} bytes, the engine ${wanted.length}; first difference at byte ${at === -1 ? Math.min(made.length, wanted.length) : at}\nSDK    ${toHex(made.subarray(Math.max(0, at - 8), at + 24))}\nengine ${toHex(wanted.subarray(Math.max(0, at - 8), at + 24))}`,
  );
}

test("a wall's founding act is the bytes the engine writes for the same wall, key and ids", () => {
  const engine = new Fields("founding.json", written("founding.json"));
  const key = OriginKey.fromSecret(fromBase64(engine.text("secret")));
  assert.equal(toHex(key.publicBytes), toHex(fromBase64(engine.text("public"))), "the same secret is the same public half");
  const place = { organization: parseId(engine.text("wall")), origin: parseId(engine.text("origin")), keyId: parseId(engine.text("key")), agent: parseId(engine.text("agent")), action: parseId(engine.text("action")) };
  const made = creationBytes({ place, signer: new Signer(key, place), transaction: parseId(engine.text("transaction")), claim: parseId(engine.text("claim")), reason: engine.text("reason") });
  sameBytes(made, fromBase64(engine.text("command")), "the founding act");
});

function sensitivity(text: string): Sensitivity {
  if (text === "sensitive" || text === "not_sensitive") {
    return text;
  }
  throw new WireError("a mark", `${JSON.stringify(text)} is neither sensitive nor not_sensitive`);
}

function effect(text: string): Effect {
  if (text === "value" || text === "fact" || text === "membership") {
    return text;
  }
  throw new WireError("an effect", `${JSON.stringify(text)} is none of value, fact or membership`);
}

function factType(text: string): FactTypeName {
  if (text === "time" || text === "amount" || text === "yes_no" || text === "text" || text === "bytes" || text === "number" || text === "decimal") {
    return text;
  }
  throw new WireError("a fact type", `${JSON.stringify(text)} is no fact type`);
}

/** The texts a list field holds. */
function texts(of: Fields, name: string): string[] {
  return of.list(name).map((each) => each.text("value"));
}

test("each kind class's stored body is the bytes the engine writes for the same kind", () => {
  const cases = [...new Fields("bodies.json", { cases: written("bodies.json") }).list("cases"), ...new Fields("operations.json", { cases: written("operations.json") }).list("cases")];
  assert.ok(cases.length >= 12, "the engine wrote its bodies");
  for (const each of cases) {
    const attributes = each.list("attributes").map((attribute) => ({ attribute: parseId(attribute.text("attribute")), mark: sensitivity(attribute.text("mark")) }));
    const wanted = fromBase64(each.text("body"));
    if (each.text("class") === "transaction") {
      sameBytes(transactionBody({ effects: texts(each, "effects").map(effect), attributes }), wanted, "the Transaction body");
      continue;
    }
    if (each.text("class") === "membership") {
      const count = (of: Fields): Count => (of.has("at_most") ? { low: of.number("low"), high: { atMost: of.number("at_most") } } : { low: of.number("low"), high: "unbounded" });
      const access = each.text("access") === "closed" ? ("closed" as const) : ("open" as const);
      sameBytes(
        membershipBody({
          access,
          state: parseId(each.text("state")),
          mark: sensitivity(each.text("mark")),
          nodeStates: texts(each, "node_states"),
          memberStates: texts(each, "member_states"),
          rules: each.list("rules").map((rule) => ({ nodeState: rule.text("node_state"), memberState: rule.text("member_state"), perNode: count(rule.object("per_node")), perMember: count(rule.object("per_member")) })),
          direction: each.text("direction") === "nested" ? "nested" : "flat",
          pairs: each.text("pairs") === "once" ? "once" : "any",
          duplicates: each.text("duplicates") === "refused" ? "refused" : "allowed",
          attributes,
        }),
        wanted,
        "the Membership body",
      );
      continue;
    }
    if (each.text("class") === "operation") {
      const bound = (of: Fields): { attribute: Id; parameter: string }[] => of.list("facts").map((fact) => ({ attribute: parseId(fact.text("attribute")), parameter: fact.text("parameter") }));
      const grant = each.text("grant");
      if (grant !== "start" && grant !== "state" && grant !== "retract" && grant !== "join" && grant !== "leave" && grant !== "move") {
        assert.fail(`the engine wrote a grant this test does not know: ${grant}`);
      }
      const steps: OperationStep[] = each.list("steps").map((step) => {
        if (step.has("start")) {
          const of = step.object("start");
          return { start: { unit: of.text("unit"), kind: of.text("kind"), facts: bound(of) } };
        }
        if (step.has("join")) {
          const of = step.object("join");
          const members = texts(of, "members");
          return of.has("node") ? { join: { node: of.text("node"), kind: of.text("kind"), members, facts: bound(of) } } : { join: { kind: of.text("kind"), members, facts: bound(of) } };
        }
        if (step.has("path")) {
          const of = step.object("path");
          return { transfer: { measure: parseId(of.text("measure")), amount: of.text("amount"), from: of.text("from"), to: of.text("to") } };
        }
        if (step.has("state")) {
          return { state: { unit: step.object("state").text("unit"), facts: bound(step.object("state")) } };
        }
        if (step.has("retract")) {
          return { retract: { unit: step.object("retract").text("unit"), facts: bound(step.object("retract")) } };
        }
        return { leave: { unit: step.object("leave").text("unit"), node: step.object("leave").text("node") } };
      });
      const parameters: OperationParameter[] = each.list("parameters").map((parameter) => {
        if (parameter.has("fact")) {
          return { name: parameter.text("name"), fact: factType(parameter.text("fact")) };
        }
        return { name: parameter.text("name"), unit: parameter.text("unit") };
      });
      sameBytes(operationBody({ parameters, grant, steps, attributes }), wanted, "an Operation body");
      continue;
    }
    if (each.text("class") === "trigger") {
      const call = (of: Fields): TriggerCall => ({
        operation: of.text("operation"),
        version: of.number("version"),
        target: parseId(of.text("target")),
        stated: of.text("stated"),
        sources: of.list("sources").map((source) => ({ parameter: source.text("parameter"), attribute: parseId(source.text("attribute")) })),
      });
      const named = each.object("origin");
      let origin: TriggerOrigin;
      if (named.has("signed")) {
        origin = "signed";
      } else if (named.has("scheduled")) {
        const scheduled = named.object("scheduled");
        origin = { scheduled: { follows: scheduled.text("follows"), due: scheduled.has("period") ? { period: { first: scheduled.object("period").number("first"), every: scheduled.object("period").number("every") } } : { fact: parseId(scheduled.text("fact")) }, calls: call(scheduled.object("calls")) } };
      } else {
        const reacting = named.object("reacting");
        origin = { reacting: { follows: reacting.text("follows"), calls: call(reacting.object("calls")) } };
      }
      sameBytes(triggerBody({ origin, attributes }), wanted, "a Trigger body");
      continue;
    }
    const facets = { state: parseId(each.text("state")), first: each.text("first"), attributes, steps: each.list("steps").map((step) => ({ from: step.text("from"), to: step.text("to") })) };
    const access = each.text("access") === "closed" ? ("closed" as const) : ("open" as const);
    const mark = sensitivity(each.text("mark"));
    if (each.text("class") === "agent") {
      sameBytes(agentBody({ access, facets, mark }), wanted, "the Agent body");
    } else if (each.text("class") === "entity") {
      const valued = each.object("valued");
      const held: "undeclared" | { measures: Id[]; owe: boolean; hold: boolean } = valued.has("undeclared")
        ? "undeclared"
        : { measures: texts(valued, "measures").map(parseId), owe: valued.boolean("owe"), hold: valued.boolean("hold") };
      sameBytes(entityBody({ access, facets, mark, valued: held }), wanted, "an Entity body");
    } else {
      assert.fail(`the engine wrote a class this test does not know: ${each.text("class")}`);
    }
  }
});
