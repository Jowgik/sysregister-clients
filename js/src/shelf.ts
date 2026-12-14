// The stored body of a kind's class (crates/unit/src/shelf.rs `Body::put`; records.rs, transactions.rs): the bytes a declared kind
// carries (`kinds_declared.body`, and the Agent kind a founding carries). The engine's encoder is the one owner of each; these are
// written from it field for field and held equal to the bytes it writes by the byte check (test/bytes.test.ts, fed by
// crates/cli/tests/bytes.rs). A class this file does not write is not offered: no function takes a class by number.
//
// The shapes offered state no rules and no mods: a kind with rules is declared in Rust until the rules' encoding is written here.

import { Put } from "./bytes.js";
import { Id } from "./id.js";
import { utf8 } from "./octets.js";
import { putRules, Rule } from "./rules.js";

/** The class numbers (`Class`). */
export enum KindClass {
  Entity = 1,
  Membership = 2,
  Operation = 3,
  Transaction = 4,
  Agent = 5,
  Trigger = 6,
}

/** Whether a unit kind's units may be changed by a primitive act (open, 1) or only by an operation (closed, 2) (`Access`). */
export type Access = "open" | "closed";

/** Whether a fact is personal data (`Sensitivity`). */
export type Sensitivity = "sensitive" | "not_sensitive";

function accessNumber(access: Access): bigint {
  return access === "open" ? 1n : 2n;
}

function sensitivityNumber(mark: Sensitivity): bigint {
  return mark === "sensitive" ? 1n : 2n;
}

/** The part of a unit kind that states: the attribute its state is stated by, the state a unit starts in, the facts it describes and the steps between states. */
export interface Facets {
  readonly state: Id;
  readonly first: string;
  /** The facts the kind describes besides its state attribute, which is always described (`Facets::new`). */
  readonly attributes: readonly { readonly attribute: Id; readonly mark: Sensitivity }[];
  /** Each step from a state to another; a state named only in a step exists (`Facets::then`). */
  readonly steps: readonly { readonly from: string; readonly to: string }[];
  /** The facts the kind declares unique among its units; each is one the kind describes (`Facets::unique`). None unless declared. */
  readonly unique?: readonly Id[];
}

/** UTF-8 byte order, the order Rust's `String` compares in. */
function byBytes(one: string, other: string): number {
  const left = new DataView(utf8(one).buffer);
  const right = new DataView(utf8(other).buffer);
  for (let at = 0; at < Math.min(left.byteLength, right.byteLength); at += 1) {
    const difference = left.getUint8(at) - right.getUint8(at);
    if (difference !== 0) {
      return difference;
    }
  }
  return left.byteLength - right.byteLength;
}

function putFacets(put: Put, facets: Facets, mark: Sensitivity): void {
  put.id(facets.state).text(facets.first);
  const described = new Map<Id, Sensitivity>([[facets.state, mark]]);
  for (const each of facets.attributes) {
    if (described.has(each.attribute)) {
      throw new KindMalformed(`the attribute ${each.attribute} is described twice`);
    }
    described.set(each.attribute, each.mark);
  }
  put.count(described.size);
  for (const attribute of [...described.keys()].sort()) {
    const held = described.get(attribute);
    if (held === undefined) {
      throw new KindMalformed("an attribute is held without its mark");
    }
    put.id(attribute).number(sensitivityNumber(held));
  }
  // The business date, unmarked (`Facets::put` writes its flag after the described facts and before the unique ones): this SDK
  // declares no business date.
  put.yesNo(false);
  // The unique facts, after the described ones and before the steps (`Facets::put`, crates/unit/src/records.rs).
  const unique = [...new Set(facets.unique === undefined ? [] : facets.unique)].sort();
  for (const attribute of unique) {
    if (!described.has(attribute)) {
      throw new KindMalformed(`the unique attribute ${attribute} is not one the kind describes`);
    }
  }
  put.count(unique.length);
  for (const attribute of unique) {
    // Each unique fact's comparison, exact (case 1, `Comparison::put`).
    put.id(attribute).number(1n);
  }
  const reached =new Map<string, Set<string>>([[facets.first, new Set()]]);
  for (const step of facets.steps) {
    const leaving = reached.get(step.from);
    if (leaving === undefined) {
      throw new KindMalformed(`the step from ${step.from} leaves a state no step or first state names`);
    }
    if (leaving.has(step.to)) {
      throw new KindMalformed(`the step from ${step.from} to ${step.to} is stated twice`);
    }
    leaving.add(step.to);
    if (!reached.has(step.to)) {
      reached.set(step.to, new Set());
    }
  }
  const leavers = [...reached.entries()].filter(([, to]) => to.size > 0).sort(([one], [other]) => byBytes(one, other));
  put.count(leavers.length);
  for (const [from, to] of leavers) {
    put.text(from).count(to.size);
    for (const name of [...to].sort(byBytes)) {
      put.text(name);
    }
  }
}

/** A kind's body that cannot be written as the engine writes it. */
export class KindMalformed extends Error {
  constructor(why: string) {
    super(`the kind's body cannot be written: ${why}`);
    this.name = "KindMalformed";
  }
}

/** The Agent kind's body (`Agent::put`): access, facets, then its rules, in the order declared. The state attribute is described with `mark`. */
export function agentBody(args: { readonly access: Access; readonly facets: Facets; readonly mark: Sensitivity; readonly rules?: readonly Rule[] }): Uint8Array {
  const put = new Put().number(accessNumber(args.access));
  putFacets(put, args.facets, args.mark);
  putRules(put, args.rules === undefined ? [] : args.rules);
  return put.done();
}

/** What an Entity's units may hold: no value, or value in these measures with these sides (`Valued`). */
export type Valued = "undeclared" | { readonly measures: readonly Id[]; readonly owe: boolean; readonly hold: boolean };

/** The Entity kind's body (`Entity::put`): access, facets, what its units hold, no rules. */
export function entityBody(args: { readonly access: Access; readonly facets: Facets; readonly mark: Sensitivity; readonly valued: Valued; readonly rules?: readonly Rule[] }): Uint8Array {
  const put = new Put().number(accessNumber(args.access));
  putFacets(put, args.facets, args.mark);
  if (args.valued === "undeclared") {
    put.number(1n);
  } else {
    const measures = [...new Set(args.valued.measures)].sort();
    if (measures.length !== args.valued.measures.length) {
      throw new KindMalformed("a measure is named twice");
    }
    put.number(2n).count(measures.length);
    for (const measure of measures) {
      put.id(measure);
    }
    put.number(args.valued.owe ? 1n : 2n).number(args.valued.hold ? 1n : 2n);
  }
  putRules(put, args.rules === undefined ? [] : args.rules);
  return put.done();
}

/** How many a node or a member may have: at least `low`, and at most `high` or no bound (`Count`). */
export interface Count {
  readonly low: number;
  readonly high: "unbounded" | { readonly atMost: number };
}

function putCount(put: Put, count: Count): void {
  put.count(count.low);
  if (count.high === "unbounded") {
    put.number(1n);
  } else {
    if (count.low > count.high.atMost) {
      throw new KindMalformed(`a count of at least ${count.low} and at most ${count.high.atMost} holds no number`);
    }
    put.number(2n).count(count.high.atMost);
  }
}

/** A Membership kind: the states of its nodes and of its members, a count rule for every pair of them, and how it is judged. */
export interface MembershipKind {
  readonly access: Access;
  readonly state: Id;
  readonly mark: Sensitivity;
  readonly nodeStates: readonly string[];
  readonly memberStates: readonly string[];
  /** One rule for every pair of a node state and a member state, and none for another (`Stating::declared`). */
  readonly rules: readonly { readonly nodeState: string; readonly memberState: string; readonly perNode: Count; readonly perMember: Count }[];
  readonly direction: "flat" | "nested";
  readonly pairs: "any" | "once";
  readonly duplicates: "allowed" | "refused";
  readonly attributes: readonly { readonly attribute: Id; readonly mark: Sensitivity }[];
  /** The rules over a node and its members, in the order declared. */
  readonly nodeRules?: readonly Rule[];
}

function stateSet(states: readonly string[], what: string): string[] {
  if (states.length === 0) {
    throw new KindMalformed(`a membership kind names at least one ${what} state`);
  }
  const set = new Set(states);
  if (set.size !== states.length) {
    throw new KindMalformed(`a ${what} state is named twice`);
  }
  return [...set].sort(byBytes);
}

/** The Membership kind's body (`Membership::put`): access, state attribute, the two state lists, the rules in the order of the pairs, direction, pairs, duplicates, the facts it describes, no rules over facts. */
export function membershipBody(kind: MembershipKind): Uint8Array {
  const nodes = stateSet(kind.nodeStates, "node");
  const members = stateSet(kind.memberStates, "member");
  const held = new Map<string, MembershipKind["rules"][number]>();
  for (const rule of kind.rules) {
    if (!nodes.includes(rule.nodeState) || !members.includes(rule.memberState)) {
      throw new KindMalformed(`the rule for ${rule.nodeState} and ${rule.memberState} names a state the kind does not`);
    }
    const key = JSON.stringify([rule.nodeState, rule.memberState]);
    if (held.has(key)) {
      throw new KindMalformed(`the rule for ${rule.nodeState} and ${rule.memberState} is stated twice`);
    }
    held.set(key, rule);
  }
  const put = new Put().number(accessNumber(kind.access)).id(kind.state).count(nodes.length);
  for (const state of nodes) {
    put.text(state);
  }
  put.count(members.length);
  for (const state of members) {
    put.text(state);
  }
  for (const node of nodes) {
    for (const member of members) {
      const rule = held.get(JSON.stringify([node, member]));
      if (rule === undefined) {
        throw new KindMalformed(`no rule for the node state ${node} and the member state ${member}`);
      }
      putCount(put, rule.perNode);
      putCount(put, rule.perMember);
    }
  }
  put.number(kind.direction === "flat" ? 1n : 2n).number(kind.pairs === "any" ? 1n : 2n).number(kind.duplicates === "allowed" ? 1n : 2n);
  const described = new Map<Id, Sensitivity>([[kind.state, kind.mark]]);
  for (const each of kind.attributes) {
    if (described.has(each.attribute)) {
      throw new KindMalformed(`the attribute ${each.attribute} is described twice`);
    }
    described.set(each.attribute, each.mark);
  }
  put.count(described.size);
  for (const attribute of [...described.keys()].sort()) {
    const mark = described.get(attribute);
    if (mark === undefined) {
      throw new KindMalformed("an attribute is held without its mark");
    }
    put.id(attribute).number(sensitivityNumber(mark));
  }
  putRules(put, kind.nodeRules === undefined ? [] : kind.nodeRules);
  return put.done();
}

/** A call of an operation kind by a trigger: the operation and its version, the unit it acts on, the parameter it states and where each parameter's value comes from (`Call`). */
export interface TriggerCall {
  readonly operation: string;
  readonly version: number;
  readonly target: Id;
  readonly stated: string;
  readonly sources: readonly { readonly parameter: string; readonly attribute: Id }[];
}

/** What starts a trigger's units: a signed act, a time, or another kind's units (`Origin`). */
export type TriggerOrigin =
  | "signed"
  | { readonly scheduled: { readonly follows: string; readonly due: { readonly period: { readonly first: number; readonly every: number } } | { readonly fact: Id }; readonly calls: TriggerCall } }
  | { readonly reacting: { readonly follows: string; readonly calls: TriggerCall } };

function putCall(put: Put, call: TriggerCall): void {
  if (call.sources.length === 0) {
    throw new KindMalformed("a trigger's call takes at least one source");
  }
  const sources = new Map(call.sources.map((each) => [each.parameter, each.attribute]));
  if (sources.size !== call.sources.length) {
    throw new KindMalformed("a parameter is named twice");
  }
  if (!sources.has(call.stated)) {
    throw new KindMalformed(`the stated parameter ${call.stated} is not a source`);
  }
  put.text(call.operation).number(BigInt(call.version)).id(call.target).text(call.stated).count(sources.size);
  for (const parameter of [...sources.keys()].sort(byBytes)) {
    const attribute = sources.get(parameter);
    if (attribute === undefined) {
      throw new KindMalformed("a parameter is held without its attribute");
    }
    put.text(parameter).id(attribute);
  }
}

/** The Trigger kind's body (`Trigger::put`): its origin, then the facts its triggers describe by id. */
export function triggerBody(args: { readonly origin: TriggerOrigin; readonly attributes: readonly { readonly attribute: Id; readonly mark: Sensitivity }[] }): Uint8Array {
  const put = new Put();
  if (args.origin === "signed") {
    put.number(1n);
  } else if ("scheduled" in args.origin) {
    const { follows, due, calls } = args.origin.scheduled;
    put.number(2n).text(follows);
    if ("period" in due) {
      if (due.period.every < 1) {
        throw new KindMalformed("a period is at least one microsecond");
      }
      put.number(1n).number(BigInt(due.period.first)).number(BigInt(due.period.every));
    } else {
      put.number(2n).id(due.fact);
    }
    putCall(put, calls);
  } else {
    put.number(3n).text(args.origin.reacting.follows);
    putCall(put, args.origin.reacting.calls);
  }
  const attributes = new Map(args.attributes.map((each) => [each.attribute, each.mark]));
  if (attributes.size !== args.attributes.length) {
    throw new KindMalformed("an attribute is described twice");
  }
  put.count(attributes.size);
  for (const attribute of [...attributes.keys()].sort()) {
    const mark = attributes.get(attribute);
    if (mark === undefined) {
      throw new KindMalformed("an attribute is held without its mark");
    }
    put.id(attribute).number(sensitivityNumber(mark));
  }
  return put.done();
}

/** A fact's type by its name, numbered once (`FactType`). */
export type FactTypeName = "time" | "amount" | "yes_no" | "text" | "bytes" | "number" | "decimal";

const FACT_TYPE: { readonly [type in FactTypeName]: bigint } = { time: 1n, amount: 2n, yes_no: 3n, text: 4n, bytes: 5n, number: 6n, decimal: 7n };

/** A parameter of an operation kind: a fact's value of a type, or an existing unit of a kind (`ParameterType`). */
export type OperationParameter = { readonly name: string; readonly fact: FactTypeName } | { readonly name: string; readonly unit: string };

/** A fact a step states, its value the call's argument named `parameter`. */
export interface BoundFact {
  readonly attribute: Id;
  readonly parameter: string;
}

/** One step of an operation kind's expansion into atoms (`Bound`). */
export type OperationStep =
  | { readonly start: { readonly unit: string; readonly kind: string; readonly facts: readonly BoundFact[] } }
  | { readonly join: { readonly node?: string; readonly kind: string; readonly members: readonly string[]; readonly facts: readonly BoundFact[] } }
  | { readonly transfer: { readonly measure: Id; readonly amount: string; readonly from: string; readonly to: string } }
  | { readonly state: { readonly unit: string; readonly facts: readonly BoundFact[] } }
  | { readonly retract: { readonly unit: string; readonly facts: readonly BoundFact[] } }
  | { readonly leave: { readonly unit: string; readonly node: string } };

/** An Operation kind: its parameters, the primitive it is granted under, its steps and the facts it describes. Its guards are not offered. */
export interface OperationKind {
  readonly parameters: readonly OperationParameter[];
  readonly grant: "start" | "state" | "retract" | "join" | "leave" | "move";
  readonly steps: readonly OperationStep[];
  readonly attributes: readonly { readonly attribute: Id; readonly mark: Sensitivity }[];
  /** The guards of the operation: rules that read the time of the act, in the order declared. */
  readonly guards?: readonly Rule[];
}

const GRANT_NUMBER: { readonly [grant in OperationKind["grant"]]: bigint } = { start: 1n, state: 2n, retract: 3n, join: 4n, leave: 5n, move: 6n };

function putBoundFacts(put: Put, facts: readonly BoundFact[]): void {
  put.count(facts.length);
  for (const fact of facts) {
    put.id(fact.attribute).text(fact.parameter);
  }
}

/** The Operation kind's body (`Operation::put`): fact parameters, unit parameters, grant, steps, the facts it describes, no guards. */
export function operationBody(kind: OperationKind): Uint8Array {
  const named = new Map<string, OperationParameter>();
  for (const parameter of kind.parameters) {
    if (named.has(parameter.name)) {
      throw new KindMalformed(`the parameter ${parameter.name} is named twice`);
    }
    named.set(parameter.name, parameter);
  }
  const ordered = [...named.values()].sort((one, other) => byBytes(one.name, other.name));
  const facts = ordered.flatMap((parameter) => ("fact" in parameter ? [{ name: parameter.name, type: FACT_TYPE[parameter.fact] }] : []));
  const units = ordered.flatMap((parameter) => ("unit" in parameter ? [{ name: parameter.name, kind: parameter.unit }] : []));
  const put = new Put().count(facts.length);
  for (const each of facts) {
    put.text(each.name).number(each.type);
  }
  put.count(units.length);
  for (const each of units) {
    put.text(each.name).text(each.kind);
  }
  put.number(GRANT_NUMBER[kind.grant]).count(kind.steps.length);
  for (const step of kind.steps) {
    if ("start" in step) {
      put.number(1n).text(step.start.unit).text(step.start.kind);
      putBoundFacts(put, step.start.facts);
    } else if ("join" in step) {
      const { node, kind: under, members, facts: stated } = step.join;
      if (members.length === 0) {
        throw new KindMalformed("a join names at least one member");
      }
      put.number(node === undefined ? 2n : 7n);
      if (node !== undefined) {
        put.text(node);
      }
      put.text(under).count(members.length);
      for (const member of members) {
        put.text(member);
      }
      putBoundFacts(put, stated);
    } else if ("transfer" in step) {
      put.number(3n).id(step.transfer.measure).text(step.transfer.amount).text(step.transfer.from).text(step.transfer.to);
    } else if ("state" in step) {
      put.number(4n).text(step.state.unit);
      putBoundFacts(put, step.state.facts);
    } else if ("retract" in step) {
      put.number(5n).text(step.retract.unit);
      putBoundFacts(put, step.retract.facts);
    } else {
      put.number(6n).text(step.leave.unit).text(step.leave.node);
    }
  }
  const attributes = new Map(kind.attributes.map((each) => [each.attribute, each.mark]));
  if (attributes.size !== kind.attributes.length) {
    throw new KindMalformed("an attribute is described twice");
  }
  put.count(attributes.size);
  for (const attribute of [...attributes.keys()].sort()) {
    const mark = attributes.get(attribute);
    if (mark === undefined) {
      throw new KindMalformed("an attribute is held without its mark");
    }
    put.id(attribute).number(sensitivityNumber(mark));
  }
  putRules(put, kind.guards === undefined ? [] : kind.guards);
  return put.done();
}

/** The effects a transaction kind allows, each by its number (`Effect`). */
export type Effect = "value" | "fact" | "membership";

const EFFECT: { readonly [effect in Effect]: bigint } = { value: 1n, fact: 2n, membership: 3n };

/** The Transaction kind's body (`Transaction::put`): whole atomicity, the effects it allows in number order, the facts it describes by id. */
export function transactionBody(args: { readonly effects: readonly Effect[]; readonly attributes: readonly { readonly attribute: Id; readonly mark: Sensitivity }[] }): Uint8Array {
  const effects = [...new Set(args.effects)].sort((one, other) => Number(EFFECT[one] - EFFECT[other]));
  if (effects.length === 0) {
    throw new KindMalformed("a transaction kind allows at least one effect");
  }
  const put = new Put().number(1n).count(effects.length);
  for (const effect of effects) {
    put.number(EFFECT[effect]);
  }
  const attributes = new Map(args.attributes.map((each) => [each.attribute, each.mark]));
  if (attributes.size !== args.attributes.length) {
    throw new KindMalformed("an attribute is described twice");
  }
  put.count(attributes.size);
  for (const attribute of [...attributes.keys()].sort()) {
    const held = attributes.get(attribute);
    if (held === undefined) {
      throw new KindMalformed("an attribute is held without its mark");
    }
    put.id(attribute).number(sensitivityNumber(held));
  }
  return put.done();
}
