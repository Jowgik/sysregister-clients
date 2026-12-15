// The answers of the front's read routes (ADR 0005 section 5; crates/front/src/answer.rs and kinds.rs, each declared once in the
// front's `wire_types!` and shown by `GET /v1/contract`): the facts a unit holds now, the members of a node, the units of a kind,
// every version of a unit and the kinds an organization holds. Every answer is read by its fields; a field the answer lacks or types otherwise is a `WireError`.

import { Id, parseId } from "./id.js";
import { Fields } from "./json.js";
import { fromBase64 } from "./octets.js";
import { decodeValue, FactValue, Stance, stanceOf } from "./fact.js";

/** A fact a unit holds, as a read shows it: its stance and the transaction that stated it. */
export interface HeldFact {
  readonly attribute: Id;
  readonly value: FactValue;
  readonly stance: Stance;
  readonly transaction: Id;
}

/** `POST /v1/walls/{wall}/reads`: the facts a unit holds now, each with its stance and the transaction that stated it; a retraction is a line of its own. */
export interface UnitFacts {
  readonly unit: Id;
  readonly facts: readonly HeldFact[];
}

/** The signed read's answer (crates/serve/src/lib.rs `facts`): each fact's value decoded by its `type`. */
export function unitFactsOf(fields: Fields): UnitFacts {
  return {
    unit: parseId(fields.text("unit")),
    facts: fields.list("facts").map((each) => ({
      attribute: parseId(each.text("attribute")),
      value: decodeValue(each.number("type"), fromBase64(each.text("value"))),
      stance: stanceOf(each.number("stance")),
      transaction: parseId(each.text("transaction")),
    })),
  };
}

/** One row of a node's memberships: a join or a leave, the transaction that made it and the node's count after it. */
export interface MemberChange {
  readonly transaction: Id;
  readonly time: bigint;
  readonly line: number;
  readonly joined: boolean;
  readonly sequence: number;
  readonly place: number;
  readonly countAfter: number;
}

export interface NodeMember {
  readonly atom: string;
  readonly member: Id;
  readonly current: boolean;
  readonly changes: readonly MemberChange[];
}

export interface NodeMembers {
  readonly node: Id;
  readonly kind: string;
  readonly version: number;
  readonly members: readonly NodeMember[];
}

export interface KindUnit {
  readonly unit: Id;
  readonly kind: string;
  readonly version: number;
  readonly transaction: Id;
}

export interface KindUnits {
  readonly kind: string;
  readonly units: readonly KindUnit[];
}

export interface VersionFact {
  readonly attribute: Id;
  readonly value: FactValue;
  readonly stance: Stance;
  readonly line: number;
}

export interface UnitVersion {
  readonly version: number;
  readonly transaction: Id;
  readonly time: bigint;
  readonly facts: readonly VersionFact[];
}

export interface UnitVersions {
  readonly unit: Id;
  readonly kind: string;
  readonly kindVersion: number;
  readonly versions: readonly UnitVersion[];
}

export interface KindFact {
  readonly attribute: Id;
  readonly sensitive: boolean;
}

export interface Transition {
  readonly from: string;
  readonly to: string;
}

export interface KindRule {
  readonly left: string;
  readonly operator: string;
  readonly right: string;
  readonly readsTime: boolean;
}

/** The value an entity kind declares its units may hold: the measures, and whether a unit may owe and whether it may hold. */
export interface ValueBody {
  readonly measures: readonly Id[];
  readonly owe: string;
  readonly hold: string;
}

export interface RecordBody {
  readonly access: string;
  readonly state: Id;
  readonly first: string;
  readonly steps: readonly Transition[];
  readonly rules: readonly KindRule[];
  /** Present for an entity kind that declares a value, null for a kind that does not. */
  readonly value: ValueBody | null;
}

/** How many, on one side of one pair of states: `highest` is null when there is no upper bound. */
export interface CountBody {
  readonly lowest: number;
  readonly highest: number | null;
}

/** The count rules of one pair of a node state and a member state. */
export interface PairBody {
  readonly nodeState: string;
  readonly memberState: string;
  readonly perNode: CountBody;
  readonly perMember: CountBody;
}

export interface NodeBody {
  readonly access: string;
  readonly state: Id;
  readonly nodeStates: readonly string[];
  readonly memberStates: readonly string[];
  readonly counts: readonly PairBody[];
  readonly pairs: string;
  readonly duplicates: string;
  readonly direction: string;
  readonly rules: readonly KindRule[];
}

export interface OperationBody {
  readonly parameters: readonly { readonly name: string; readonly holds: string }[];
  readonly expansion: readonly { readonly step: string; readonly says: string }[];
  readonly guards: readonly KindRule[];
}

export interface TransactionBody {
  readonly atomicity: string;
  readonly effects: readonly { readonly effect: string; readonly number: number }[];
}

/** One kind version in force, with the body its class gives: exactly one of the four bodies is present for a class that has one. */
export interface HeldKind {
  readonly classNumber: number;
  readonly className: string;
  readonly name: string;
  readonly version: number;
  readonly transaction: Id;
  readonly carried: string;
  readonly facts: readonly KindFact[];
  readonly record: RecordBody | null;
  readonly node: NodeBody | null;
  readonly operation: OperationBody | null;
  readonly transactionKind: TransactionBody | null;
}

export interface OrganizationKinds {
  readonly organization: Id;
  readonly kinds: readonly HeldKind[];
}

export function nodeMembersOf(fields: Fields): NodeMembers {
  return {
    node: parseId(fields.text("node")),
    kind: fields.text("kind"),
    version: fields.number("version"),
    members: fields.list("members").map((member) => ({
      atom: member.text("atom"),
      member: parseId(member.text("member")),
      current: member.boolean("current"),
      changes: member.list("changes").map((change) => ({
        transaction: parseId(change.text("transaction")),
        time: BigInt(change.number("time")),
        line: change.number("line"),
        joined: change.boolean("joined"),
        sequence: change.number("sequence"),
        place: change.number("place"),
        countAfter: change.number("count_after"),
      })),
    })),
  };
}

export function kindUnitsOf(fields: Fields): KindUnits {
  return {
    kind: fields.text("kind"),
    units: fields.list("units").map((each) => ({ unit: parseId(each.text("unit")), kind: each.text("kind"), version: each.number("version"), transaction: parseId(each.text("transaction")) })),
  };
}

export function unitVersionsOf(fields: Fields): UnitVersions {
  return {
    unit: parseId(fields.text("unit")),
    kind: fields.text("kind"),
    kindVersion: fields.number("kind_version"),
    versions: fields.list("versions").map((each) => ({
      version: each.number("version"),
      transaction: parseId(each.text("transaction")),
      time: BigInt(each.number("time")),
      facts: each.list("facts").map((fact) => ({
        attribute: parseId(fact.text("attribute")),
        value: decodeValue(fact.number("value_type"), fromBase64(fact.text("value"))),
        stance: stanceOf(fact.number("stance")),
        line: fact.number("line"),
      })),
    })),
  };
}

/** The part `name` of an answer when it is there, else null: the front leaves out the bodies a class does not have. */
function present<T>(fields: Fields, name: string, read: (inner: Fields) => T): T | null {
  return fields.has(name) ? read(fields.object(name)) : null;
}

function ruleOf(rule: Fields): KindRule {
  return { left: rule.text("left"), operator: rule.text("operator"), right: rule.text("right"), readsTime: rule.boolean("reads_time") };
}

function countOf(count: Fields): CountBody {
  return { lowest: count.number("lowest"), highest: count.has("highest") ? count.number("highest") : null };
}

function heldKindOf(fields: Fields): HeldKind {
  return {
    classNumber: fields.number("class"),
    className: fields.text("class_name"),
    name: fields.text("name"),
    version: fields.number("version"),
    transaction: parseId(fields.text("transaction")),
    carried: fields.text("carried"),
    facts: fields.list("facts").map((fact) => ({ attribute: parseId(fact.text("attribute")), sensitive: fact.boolean("sensitive") })),
    record: present(fields, "record", (record) => ({
      access: record.text("access"),
      state: parseId(record.text("state")),
      first: record.text("first"),
      steps: record.list("steps").map((step) => ({ from: step.text("from"), to: step.text("to") })),
      rules: record.list("rules").map(ruleOf),
      value: present(record, "value", (value) => ({ measures: value.texts("measures").map(parseId), owe: value.text("owe"), hold: value.text("hold") })),
    })),
    node: present(fields, "node", (node) => ({
      access: node.text("access"),
      state: parseId(node.text("state")),
      nodeStates: node.texts("node_states"),
      memberStates: node.texts("member_states"),
      counts: node.list("counts").map((pair) => ({
        nodeState: pair.text("node_state"),
        memberState: pair.text("member_state"),
        perNode: countOf(pair.object("per_node")),
        perMember: countOf(pair.object("per_member")),
      })),
      pairs: node.text("pairs"),
      duplicates: node.text("duplicates"),
      direction: node.text("direction"),
      rules: node.list("rules").map(ruleOf),
    })),
    operation: present(fields, "operation", (operation) => ({
      parameters: operation.list("parameters").map((each) => ({ name: each.text("name"), holds: each.text("holds") })),
      expansion: operation.list("expansion").map((each) => ({ step: each.text("step"), says: each.text("says") })),
      guards: operation.list("guards").map(ruleOf),
    })),
    transactionKind: present(fields, "transaction_kind", (body) => ({
      atomicity: body.text("atomicity"),
      effects: body.list("effects").map((each) => ({ effect: each.text("effect"), number: each.number("number") })),
    })),
  };
}

export function organizationKindsOf(fields: Fields): OrganizationKinds {
  return { organization: parseId(fields.text("wall")), kinds: fields.list("kinds").map(heldKindOf) };
}
