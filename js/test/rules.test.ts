// The byte check of rules and mods (ADR 0005 section 4): the SDK's kind bodies carrying rules (an Entity's, an Agent's, a Membership's node
// rules, an Operation's guards) and a Mod's body equal, byte for byte, the bytes the engine wrote for the same inputs at test time
// (crates/front/tests/bytes_rules.rs, run by sdk/typescript/scripts/test.sh before this). Nothing here is a typed expectation.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  agentBody,
  entityBody,
  FactValue,
  Fields,
  fromBase64,
  Holder,
  Id,
  Json,
  membershipBody,
  Operand,
  operationBody,
  Operator,
  parseId,
  parseJson,
  Rule,
  RuleFactType,
  RuleFilter,
  RuleValue,
  Sensitivity,
  toHex,
  value,
  WireError,
} from "../src/index.js";
import { need } from "./env.js";

function sameBytes(made: Uint8Array, wanted: Uint8Array, what: string): void {
  const at = made.findIndex((byte, index) => byte !== wanted[index]);
  assert.ok(
    made.length === wanted.length && at === -1,
    `${what}: the SDK wrote ${made.length} bytes, the engine ${wanted.length}; first difference at byte ${at === -1 ? Math.min(made.length, wanted.length) : at}\nSDK    ${toHex(made.subarray(Math.max(0, at - 8), at + 24))}\nengine ${toHex(wanted.subarray(Math.max(0, at - 8), at + 24))}`,
  );
}

function oneOf<T extends string>(text: string, names: readonly T[], what: string): T {
  const found = names.find((name) => name === text);
  if (found === undefined) {
    throw new WireError(what, `${JSON.stringify(text)} is none of ${names.join(", ")}`);
  }
  return found;
}

const HOLDERS = ["unit", "member", "node", "peer"] as const;
const TYPES = ["time", "amount", "yes_no", "text", "bytes", "number", "decimal"] as const;
const OPERATORS = ["equal", "not_equal", "less_than", "less_than_or_equal", "greater_than", "greater_than_or_equal", "between", "overlaps", "disjoint", "contains", "adjacent", "implies"] as const;
const FOLDS = ["sum", "minimum", "maximum", "distinct"] as const;

const holder = (text: string): Holder => oneOf(text, HOLDERS, "a holder");
const factType = (text: string): RuleFactType => oneOf(text, TYPES, "a fact type");

function factValue(of: Fields): FactValue {
  switch (oneOf(of.text("type"), TYPES, "a fact value's type")) {
    case "time":
      return value.time(BigInt(of.number("number")));
    case "amount":
      return value.amount(BigInt(of.number("number")));
    case "number":
      return value.number(BigInt(of.number("number")));
    case "text":
      return value.text(of.text("text"));
    default:
      throw new WireError("a fact value", "the engine wrote a type this test has no case for");
  }
}

function ruleValue(of: Fields): RuleValue {
  if (of.has("fact")) {
    return { fact: factValue(of.object("fact")) };
  }
  if (of.has("id")) {
    return { id: parseId(of.text("id")) };
  }
  const span = of.object("time_span");
  return { time_span: { start: BigInt(span.number("start")), end: BigInt(span.number("end")) } };
}

function filter(of: Fields): RuleFilter {
  return { ...(of.has("kind") ? { kind: of.text("kind") } : {}), ...(of.has("state") ? { state: of.text("state") } : {}) };
}

function operandOf(json: Json): Operand {
  if (json === "act_time" || json === "act_agent") {
    return json;
  }
  const of = new Fields("an operand", json);
  if (of.has("fact")) {
    const fact = of.object("fact");
    return { fact: { holder: holder(fact.text("holder")), attribute: parseId(fact.text("attribute")), type: factType(fact.text("type")) } };
  }
  if (of.has("identity")) {
    return { identity: holder(of.text("identity")) };
  }
  if (of.has("constant")) {
    return { constant: ruleValue(of.object("constant")) };
  }
  if (of.has("span")) {
    const span = of.object("span");
    return { span: { holder: holder(span.text("holder")), start: parseId(span.text("start")), end: parseId(span.text("end")), type: span.text("type") === "amount" ? "amount" : "time" } };
  }
  if (of.has("bounds")) {
    return { bounds: { low: ruleValue(of.object("bounds").object("low")), high: ruleValue(of.object("bounds").object("high")) } };
  }
  if (of.has("count")) {
    return { count: filter(of.object("count")) };
  }
  if (of.has("fold")) {
    const fold = of.object("fold");
    return { fold: { function: oneOf(fold.text("function"), FOLDS, "a fold"), attribute: parseId(fold.text("attribute")), type: factType(fold.text("type")), filter: filter(fold.object("filter")) } };
  }
  if (of.has("present")) {
    return { present: { holder: holder(of.object("present").text("holder")), attribute: parseId(of.object("present").text("attribute")) } };
  }
  if (of.has("check")) {
    return { check: ruleOf(of.object("check").toJson()) };
  }
  if (of.has("stated")) {
    return { stated: parseId(of.text("stated")) };
  }
  if (of.has("agent_of_earlier")) {
    return { agent_of_earlier: { holder: holder(of.object("agent_of_earlier").text("holder")), attribute: parseId(of.object("agent_of_earlier").text("attribute")) } };
  }
  return { holding: { holder: holder(of.object("holding").text("holder")), measure: parseId(of.object("holding").text("measure")) } };
}

function ruleOf(json: Json): Rule {
  const of = new Fields("a rule", json);
  const operator: Operator = oneOf(of.text("operator"), OPERATORS, "an operator");
  const side = (name: string): Operand => {
    const raw = json !== null && typeof json === "object" && !Array.isArray(json) ? json[name] : undefined;
    if (raw === undefined) {
      throw new WireError("a rule", `no ${name} operand`);
    }
    return operandOf(raw);
  };
  return { left: side("left"), operator, right: side("right") };
}

function rulesOf(of: Fields, name: string): Rule[] {
  return of.list(name).map((rule) => ruleOf(rule.toJson()));
}

function marks(of: Fields): { attribute: Id; mark: Sensitivity }[] {
  return of.list("attributes").map((each) => ({ attribute: parseId(each.text("attribute")), mark: each.text("mark") === "sensitive" ? "sensitive" : "not_sensitive" }));
}

function texts(of: Fields, name: string): string[] {
  return of.list(name).map((each) => each.text("value"));
}

test("a kind's rules, an operation's guards and a mod's body are the bytes the engine writes for the same inputs", () => {
  const cases = new Fields("rules.json", { cases: parseJson(readFileSync(join(need("JOWGIK_BYTES_DIR"), "rules.json"), "utf8")) }).list("cases");
  assert.equal(cases.length, 5, "the engine wrote its five cases");
  let checked = 0;
  for (const each of cases) {
    const wanted = fromBase64(each.text("body"));
    const access = each.has("access") && each.text("access") === "closed" ? ("closed" as const) : ("open" as const);
    const attributes = marks(each);
    if (each.text("class") === "operation") {
      const parameters = each.list("parameters").map((parameter) => ({ name: parameter.text("name"), fact: oneOf(parameter.text("fact"), TYPES, "a fact type") }));
      const steps = each.list("steps").map((step) => {
        const start = step.object("start");
        return { start: { unit: start.text("unit"), kind: start.text("kind"), facts: start.list("facts").map((fact) => ({ attribute: parseId(fact.text("attribute")), parameter: fact.text("parameter") })) } };
      });
      sameBytes(operationBody({ parameters, grant: "start", steps, attributes, guards: rulesOf(each, "guards") }), wanted, "an Operation body with guards");
    } else if (each.text("class") === "membership") {
      const count = (of: Fields): { low: number; high: "unbounded" } => ({ low: of.number("low"), high: "unbounded" });
      sameBytes(
        membershipBody({
          access,
          state: parseId(each.text("state")),
          mark: "not_sensitive",
          nodeStates: texts(each, "node_states"),
          memberStates: texts(each, "member_states"),
          rules: each.list("rules").map((rule) => ({ nodeState: rule.text("node_state"), memberState: rule.text("member_state"), perNode: count(rule.object("per_node")), perMember: count(rule.object("per_member")) })),
          direction: "flat",
          pairs: "any",
          duplicates: "allowed",
          attributes,
          nodeRules: rulesOf(each, "node_rules"),
        }),
        wanted,
        "a Membership body with node rules",
      );
    } else {
      const facets = { state: parseId(each.text("state")), first: each.text("first"), attributes, steps: each.list("steps").map((step) => ({ from: step.text("from"), to: step.text("to") })) };
      const mark = each.text("mark") === "sensitive" ? ("sensitive" as const) : ("not_sensitive" as const);
      if (each.text("class") === "agent") {
        sameBytes(agentBody({ access, facets, mark, rules: rulesOf(each, "rules") }), wanted, "an Agent body with rules");
      } else {
        sameBytes(entityBody({ access, facets, mark, valued: "undeclared", rules: rulesOf(each, "rules") }), wanted, each.has("mod") ? "a Mod's body" : "an Entity body with rules");
      }
    }
    checked += 1;
  }
  assert.equal(checked, 5);
});
