// A command (crates/engine/src/command.rs, command/bytes.rs; ADR 0005 section 5): what an organization's writer is asked to apply. The origin
// signs the command's hash (`hash`, the leaf of every field of the command) in its trigger, and the front takes the command as
// the bytes the engine stores (`encode`), base64 in JSON. The two are written here from the engine's own two functions, field for
// field, in the same order; the front's acceptance of a signed command is the test that they agree.
//
// What a command holds that this SDK states: the transfers, the starts, the changes of units' facts, the declarations of
// facts and measures, the key changes and the facts of the action (a kind version an act carries, `carriedFacts`). Every other list of the
// engine's command (the declared kinds, the endings, the joins, the call of an operation kind, the node's and the transaction's facts,
// the reads) is written empty: a command that needs one is not
// built here yet, and a list that is empty is the same bytes the engine writes for an empty list.

import { Put } from "./bytes.js";
import { CARRIED } from "./carried.js";
import { concat, i64 } from "./octets.js";
import { putReceived, Received, Signer } from "./claim.js";
import { declarationFields, FactDeclaration, putDeclaration } from "./declaration.js";
import { ActFactAsk, encodeValue, FactAsk, FactValue, factTypeNumber, stanceNumber, value } from "./fact.js";
import { Id, idAt, issueId } from "./id.js";
import { Domain, field, Field, leaf } from "./leaf.js";
import { begunNodeId } from "./node_id.js";

const COMMAND_TAG = "jowgik.command.hash.1";

/** The unit primitives, numbered once (crates/action/src/operation.rs `Operation`). */
export enum Operation {
  Start = 1,
  State = 2,
  Retract = 3,
  Join = 4,
  Leave = 5,
  Transfer = 6,
  Declare = 7,
  End = 8,
  Create = 9,
  BeginKey = 10,
  EndKey = 11,
  Grant = 12,
  Read = 13,
}

/** The id of the action that calls the operation, derived from its number alone (`Operation::action`). */
export function actionOf(operation: Operation): Id {
  return idAt(0n, concat([i64(BigInt(operation)), new Uint8Array(2)]));
}

/** Whether a unit may owe (below zero) and whether it may hold (above zero): set once at its start (rule 4). */
export interface Sides {
  readonly owe: boolean;
  readonly hold: boolean;
}

/** A transfer: a measure, an amount, the unit it leaves and the unit it reaches (the engine's `Move`). */
export interface Transfer {
  readonly measure: Id;
  readonly amount: bigint;
  readonly from: Id;
  readonly to: Id;
}

/** A unit the act starts: its id, its sides, the kind and version it is realized under, the attribute the kind states a unit's state by, and the facts it states. */
export interface Start {
  readonly unit: Id;
  readonly sides: Sides;
  readonly kind: { readonly name: string; readonly version: bigint };
  readonly stateAttribute: Id;
  readonly facts: readonly FactAsk[];
}

/** A unit the act changes: the facts it states or takes back. */
export interface Change {
  readonly unit: Id;
  readonly facts: readonly FactAsk[];
}

/** A declaration the act makes: a fact a unit may state, with its type and limits (case 1), or a measure a unit may hold value in (case 2). */
export type Declaration = { readonly case: "fact"; readonly declaration: FactDeclaration } | { readonly case: "measure"; readonly measure: Id };

/** A change of the organization's origin keys: a public key begins, or the key of an id ends. */
export type Keying =
  | { readonly case: "begin"; readonly origin: Id; readonly id: Id; readonly agent: Id; readonly publicBytes: Uint8Array }
  | { readonly case: "end"; readonly key: Id };

/** The atom a node member realizes (`node::member::Atom`), numbered once. */
export enum Atom {
  Record = 1,
  Trigger = 2,
  Action = 3,
  Transaction = 4,
  Node = 5,
}

/** A unit of a node (`node::member::Member`): the atom it realizes and its issued id. */
export interface AtomMember {
  readonly atom: Atom;
  readonly id: Id;
}

/** Whether a member joins a node or leaves it (`node::change::Step`). */
export type LinkStepKind = "join" | "leave";

/** A membership change: a member, the node and whether it joins or leaves (`Asked::steps`). */
export interface LinkStep {
  readonly member: AtomMember;
  readonly node: Id;
  readonly step: LinkStepKind;
}

/** A fact a node begun is asked to state (`node::fact::Ask`): a value, or the decision of the deciding act. */
export type NodeAsk =
  | { readonly case: "fact"; readonly attribute: Id; readonly value: FactValue }
  | { readonly case: "approval"; readonly attribute: Id; readonly decision: "approved" | "rejected" };

/** A structural node a command begins (`node::link::Beginning`): its wall, transaction, position, first members, facts and kind. */
export interface Beginning {
  readonly wall: Id;
  readonly transaction: Id;
  readonly position: number;
  readonly members: readonly AtomMember[];
  readonly facts: readonly NodeAsk[];
  readonly kind: { readonly name: string; readonly version: bigint };
}

/** The membership part of a content (`Asked`): joins and leaves, and the nodes it begins. */
export interface Links {
  readonly steps: readonly LinkStep[];
  readonly begun: readonly Beginning[];
}

/** A grant node a command begins (`Content::grants`): the node, the operation it grants and its encoded scope (`Clauses::encode`). */
export interface GrantNode {
  readonly node: Id;
  readonly operation: Operation;
  readonly scopeBytes: Uint8Array;
}

/**
 * The call of an operation kind an act makes (`Naming`): the kind's name and the version in force, the one operation its claim is signed
 * under (the kind's `grant`), each argument by its parameter's name and each existing unit handed to a unit parameter. The wall's writer
 * expands the call from the kind it holds, so the act's transfers, starts and changes are the kind's own steps.
 */
export interface Call {
  readonly name: string;
  readonly version: bigint;
  readonly grant: Operation;
  readonly arguments: readonly { readonly parameter: string; readonly value: FactValue }[];
  readonly units: readonly { readonly parameter: string; readonly unit: Id }[];
}

/** One content of an act (`Content`): its transaction's id, its reason, and what it does. */
export interface Content {
  /** The operation kind the act calls, or none: a call carries no other part, the writer expands it. */
  readonly call: Call | null;
  readonly transaction: Id;
  readonly reason: string;
  readonly transfers: readonly Transfer[];
  readonly starts: readonly Start[];
  readonly changes: readonly Change[];
  readonly declarations: readonly Declaration[];
  readonly keyings: readonly Keying[];
  /** The facts the act's action states, in order: the kind version an act that declares one or moves to one carries (`carriedFacts`); none for every other act. */
  readonly actionFacts: readonly ActFactAsk[];
  /** The joins, leaves and founded nodes (`Asked`). */
  readonly links: Links;
  /** The grant nodes this content begins, each by the node it begins (`Content::grants`). */
  readonly grants: readonly GrantNode[];
}

/** The content does the work of no one operation or of several: an act is one operation (design.md 4.2). */
export class NoSingleOperation extends Error {
  constructor(readonly used: readonly Operation[]) {
    super(`an act calls exactly one operation; this one uses ${used.length === 0 ? "none" : used.map((each) => Operation[each]).join(", ")}`);
    this.name = "NoSingleOperation";
  }
}

/** The unit primitives the content uses, derived from the content (`Content::used`). */
export function used(content: Content): Operation[] {
  const found = new Set<Operation>();
  if (content.starts.length > 0) {
    found.add(Operation.Start);
  }
  for (const each of content.changes) {
    for (const fact of each.facts) {
      found.add(fact.stance === "assert" ? Operation.State : Operation.Retract);
    }
  }
  if (content.transfers.length > 0) {
    found.add(Operation.Transfer);
  }
  if (content.declarations.length > 0) {
    found.add(Operation.Declare);
  }
  // An act whose action states the act number carries a kind version, which declares it or moves to it: the operation Declare (`Carried::marked`).
  if (content.actionFacts.some((each) => each.attribute === CARRIED.act)) {
    found.add(Operation.Declare);
  }
  for (const each of content.links.steps) {
    found.add(each.step === "join" ? Operation.Join : Operation.Leave);
  }
  // A node a start's link expands to is the start's own; written here no start expands one, so every begun node is a join (`Content::used`).
  if (content.links.begun.length > 0) {
    found.add(Operation.Join);
  }
  for (const each of content.keyings) {
    found.add(each.case === "begin" ? Operation.BeginKey : Operation.EndKey);
  }
  // A call of an operation kind is the one operation its grant names (`Content::called`); the writer expands the rest.
  if (content.call !== null) {
    found.add(content.call.grant);
  }
  return [...found].sort((one, other) => one - other);
}

/** The one operation the content calls (`Content::called`). */
export function called(content: Content): Operation {
  if (content.grants.length > 0) {
    // A grant command calls Grant when it does nothing else: its grant nodes and, for each read grant, one record unit (`grant_call`).
    const reads = content.grants.filter((each) => each.operation === Operation.Read).length;
    const alone =
      content.changes.length === 0 &&
      content.transfers.length === 0 &&
      content.declarations.length === 0 &&
      content.keyings.length === 0 &&
      content.links.steps.length === 0 &&
      content.starts.length === reads;
    if (!alone) {
      const operations = [...new Set([...used(content), Operation.Grant])].sort((one, other) => one - other);
      throw new NoSingleOperation(operations);
    }
    return Operation.Grant;
  }
  const operations = used(content);
  const [only, ...rest] = operations;
  if (only === undefined || rest.length > 0) {
    throw new NoSingleOperation(operations);
  }
  return only;
}

function factFields(fact: FactAsk): Field[] {
  return [field.id(fact.attribute), field.int(factTypeNumber(fact.value)), field.bytes(encodeValue(fact.value)), field.int(stanceNumber(fact.stance))];
}

/** The fact an action states as fields of the command's hash: its attribute, its type's number and its value's bytes (`ActFact::fields`). */
function actFactFields(fact: ActFactAsk): Field[] {
  return [field.id(fact.attribute), field.int(factTypeNumber(fact.value)), field.bytes(encodeValue(fact.value))];
}

/** A node's asked fact as fields of the command's hash (`Ask::fields`): its case, its attribute, its type's number and its value's bytes. */
function nodeAskFields(ask: NodeAsk): Field[] {
  switch (ask.case) {
    case "fact":
      return [field.int(1n), field.id(ask.attribute), field.int(factTypeNumber(ask.value)), field.bytes(encodeValue(ask.value))];
    case "approval": {
      const decided = value.yesNo(ask.decision === "approved");
      return [field.int(2n), field.id(ask.attribute), field.int(factTypeNumber(decided)), field.bytes(encodeValue(decided))];
    }
  }
}

function memberAtomNumber(member: AtomMember): bigint {
  return BigInt(member.atom);
}

function stepNumber(step: LinkStepKind): bigint {
  return step === "join" ? 1n : 2n;
}

/** The links part of a command's hash (`Asked::fields`): the steps, then the begun nodes with their grants. */
function linksFields(content: Content): Field[] {
  const fields: Field[] = [field.count(content.links.steps.length)];
  for (const each of content.links.steps) {
    fields.push(field.int(memberAtomNumber(each.member)), field.id(each.member.id), field.id(each.node), field.int(stepNumber(each.step)));
  }
  fields.push(field.count(content.links.begun.length));
  for (const each of content.links.begun) {
    const node = begunNodeId(each.wall, each.transaction, each.position);
    fields.push(field.id(node), field.count(each.facts.length));
    for (const fact of each.facts) {
      fields.push(...nodeAskFields(fact));
    }
    fields.push(field.count(each.members.length));
    for (const member of each.members) {
      fields.push(field.int(memberAtomNumber(member)), field.id(member.id));
    }
    const grant = content.grants.find((eachGrant) => eachGrant.node === node);
    fields.push(grant === undefined ? field.absent() : field.int(BigInt(grant.operation)));
  }
  return fields;
}

/** The grants part of a command's hash (`Content::fields`): the count, then the scope bytes of each grant in node order. */
function grantFields(content: Content): Field[] {
  const ordered = [...content.grants].sort((one, other) => (one.node < other.node ? -1 : one.node > other.node ? 1 : 0));
  const fields: Field[] = [field.count(ordered.length)];
  for (const each of ordered) {
    fields.push(field.id(each.node), field.bytes(each.scopeBytes));
  }
  return fields;
}

function putMember(put: Put, member: AtomMember): void {
  put.number(memberAtomNumber(member)).id(member.id);
}

function putNodeAsk(put: Put, ask: NodeAsk): void {
  switch (ask.case) {
    case "fact":
      put.number(1n).id(ask.attribute).number(factTypeNumber(ask.value)).bytes(encodeValue(ask.value));
      break;
    case "approval":
      put.number(2n).id(ask.attribute).number(ask.decision === "approved" ? 1n : 2n);
      break;
  }
}

function putBeginning(put: Put, node: Beginning): void {
  put.id(node.wall).id(node.transaction).count(node.position);
  put.count(node.members.length);
  for (const member of node.members) {
    putMember(put, member);
  }
  put.count(node.facts.length);
  for (const fact of node.facts) {
    putNodeAsk(put, fact);
  }
  // The kind pinned at its version (`Pinned::put`): its name and version; the pinned form carries no modding case.
  put.text(node.kind.name).number(node.kind.version);
}

function putBegun(put: Put, node: Beginning, grants: readonly GrantNode[]): void {
  putBeginning(put, node);
  const id = begunNodeId(node.wall, node.transaction, node.position);
  const grant = grants.find((each) => each.node === id);
  if (grant === undefined) {
    put.number(1n);
  } else {
    // A grant node (`BegunCase::Granting`): its operation number and its encoded scope bytes with their count.
    put.number(2n).number(BigInt(grant.operation)).bytes(grant.scopeBytes);
  }
}

function permit(allowed: boolean): bigint {
  return allowed ? 1n : 2n;
}

/** The hash of the whole command, in one fixed encoding (`Command::hash`): the leaf of every field the command holds but its trigger's own. */
export function hash(content: Content): Uint8Array {
  const fields: Field[] = [
    field.text(COMMAND_TAG),
    // The trigger's facts: none. Its kind: the generic one. The node's facts: none.
    field.count(0),
    field.absent(),
    field.count(0),
    field.id(content.transaction),
    field.text(content.reason),
    field.count(content.transfers.length),
  ];
  for (const each of content.transfers) {
    fields.push(field.id(each.measure), field.int(each.amount), field.id(each.from), field.id(each.to));
  }
  fields.push(field.count(content.starts.length));
  for (const each of content.starts) {
    // The start's unit, its two sides, its kind and version, the unit's own mod of the kind (absent: none), the count of its facts and each fact.
    fields.push(field.id(each.unit), field.int(permit(each.sides.owe)), field.int(permit(each.sides.hold)), field.text(each.kind.name), field.int(each.kind.version), field.absent(), field.absent(), field.count(each.facts.length));
    for (const fact of each.facts) {
      fields.push(...factFields(fact));
    }
  }
  fields.push(field.count(content.changes.length));
  for (const each of content.changes) {
    // What the change names: a unit (case 1), its id, the count of its facts and each fact.
    fields.push(field.int(1n), field.id(each.unit), field.count(each.facts.length));
    for (const fact of each.facts) {
      fields.push(...factFields(fact));
    }
  }
  fields.push(field.count(content.declarations.length));
  for (const each of content.declarations) {
    switch (each.case) {
      case "fact":
        fields.push(field.int(1n), ...declarationFields(each.declaration));
        break;
      case "measure":
        fields.push(field.int(2n), field.id(each.measure));
        break;
    }
  }
  // The endings: none.
  fields.push(field.count(0));
  fields.push(field.count(content.keyings.length));
  for (const each of content.keyings) {
    switch (each.case) {
      case "begin":
        fields.push(field.int(1n), field.id(each.origin), field.id(each.id), field.id(each.agent), field.bytes(each.publicBytes));
        break;
      case "end":
        fields.push(field.int(2n), field.id(each.key));
        break;
    }
  }
  fields.push(field.count(content.actionFacts.length));
  for (const each of content.actionFacts) {
    fields.push(...actFactFields(each));
  }
  fields.push(
    // The transaction's facts: none.
    field.count(0),
  );
  fields.push(...linksFields(content));
  fields.push(...grantFields(content));
  fields.push(
    // What the act is to its organization: an act of a created organization (case 1), no automation agent.
    field.int(1n),
    field.absent(),
  );
  // The call of an operation kind (`Naming::fields`): its name, version and grant, each argument, each unit handed; none is one absent field.
  if (content.call === null) {
    fields.push(field.absent());
  } else {
    fields.push(field.text(content.call.name), field.int(content.call.version), field.int(BigInt(content.call.grant)), field.count(content.call.arguments.length));
    for (const each of content.call.arguments) {
      fields.push(field.text(each.parameter), field.int(factTypeNumber(each.value)), field.bytes(encodeValue(each.value)));
    }
    fields.push(field.count(content.call.units.length));
    for (const each of content.call.units) {
      fields.push(field.text(each.parameter), field.id(each.unit));
    }
  }
  // The reads: none. The transaction's kind: the generic one.
  fields.push(field.count(0), field.absent());
  return leaf(Domain.Command, fields);
}

function putFact(put: Put, fact: FactAsk): void {
  put.id(fact.attribute).number(factTypeNumber(fact.value)).bytes(encodeValue(fact.value)).number(stanceNumber(fact.stance));
}

/** The bytes a signed command is stored as (`Command::encode`), which the front takes in base64. */
export function encode(content: Content, received: Received): Uint8Array {
  const put = new Put();
  // The trigger: signed by an origin, the claim and its signature whole (case 1).
  put.number(1n);
  putReceived(put, received);
  // The trigger's facts: none; its kind: generic (case 1); the node's facts: none.
  put.count(0).number(1n).count(0);
  put.id(content.transaction).text(content.reason);
  put.count(content.transfers.length);
  for (const each of content.transfers) {
    put.id(each.measure).number(each.amount).id(each.from).id(each.to);
  }
  put.count(content.starts.length);
  for (const each of content.starts) {
    put.id(each.unit).number(permit(each.sides.owe)).number(permit(each.sides.hold));
    // What the unit is realized under: the kind's name and version, no mod (case 1).
    put.text(each.kind.name).number(each.kind.version).number(1n);
    put.count(each.facts.length);
    for (const fact of each.facts) {
      putFact(put, fact);
    }
    put.id(each.stateAttribute);
  }
  put.count(content.changes.length);
  for (const each of content.changes) {
    put.number(1n).id(each.unit).count(each.facts.length);
    for (const fact of each.facts) {
      putFact(put, fact);
    }
  }
  put.count(content.declarations.length);
  for (const each of content.declarations) {
    switch (each.case) {
      case "fact":
        put.number(1n);
        putDeclaration(put, each.declaration);
        break;
      case "measure":
        put.number(2n).id(each.measure);
        break;
    }
  }
  // The endings: none.
  put.count(0);
  put.count(content.keyings.length);
  for (const each of content.keyings) {
    switch (each.case) {
      case "begin":
        put.number(1n).id(each.origin).id(each.id).id(each.agent).raw(each.publicBytes);
        break;
      case "end":
        put.number(2n).id(each.key);
        break;
    }
  }
  // The action's facts, each its attribute, its type's number and its bytes (`ActFacts::put`).
  put.count(content.actionFacts.length);
  for (const each of content.actionFacts) {
    put.id(each.attribute).number(factTypeNumber(each.value)).bytes(encodeValue(each.value));
  }
  // The transaction's facts: none. The links: each step, then each begun node with its grant. An act of a created organization (case 1).
  put.count(0);
  put.count(content.links.steps.length);
  for (const each of content.links.steps) {
    putMember(put, each.member);
    put.id(each.node).number(stepNumber(each.step));
  }
  put.count(content.links.begun.length);
  for (const each of content.links.begun) {
    putBegun(put, each, content.grants);
  }
  put.number(1n);
  // The call of an operation kind: none (generic, case 1) or one (case 2: its name, version, grant, each argument by parameter, type and
  // bytes, each unit handed by parameter and id); the reads: none; the transaction's kind: generic (case 1).
  if (content.call === null) {
    put.number(1n);
  } else {
    put.number(2n).text(content.call.name).number(content.call.version).number(BigInt(content.call.grant)).count(content.call.arguments.length);
    for (const each of content.call.arguments) {
      put.text(each.parameter).number(factTypeNumber(each.value)).bytes(encodeValue(each.value));
    }
    put.count(content.call.units.length);
    for (const each of content.call.units) {
      put.text(each.parameter).id(each.unit);
    }
  }
  put.count(0).number(1n);
  return put.done();
}

/** A command made and signed: its bytes, the transaction it asks for and the operation it calls. */
export interface SignedCommand {
  readonly bytes: Uint8Array;
  readonly transaction: Id;
  readonly operation: Operation;
}

/** The command `content` names, signed by `signer` over its hash, naming the action of the one operation it calls. With `idempotencyKey`, the claim carries it as its custom key: a retry with the same key and the same command answers its recorded outcome. */
export function signCommand(signer: Signer, content: Content, idempotencyKey?: string): SignedCommand {
  const claim = issueId();
  const operation = called(content);
  const received = idempotencyKey === undefined ? signer.proveCommandUnder(claim, hash(content), actionOf(operation)) : signer.proveCommandKeyed(claim, hash(content), actionOf(operation), idempotencyKey);
  return { bytes: encode(content, received), transaction: content.transaction, operation };
}

/** The same command under the claim id `claim`: its id names when the claim was made, and is the claim's custom key. */
export function signCommandUnder(signer: Signer, content: Content, claim: Id): SignedCommand {
  const operation = called(content);
  const received = signer.proveCommandUnder(claim, hash(content), actionOf(operation));
  return { bytes: encode(content, received), transaction: content.transaction, operation };
}

/** A content under the transaction id `transaction`, for `reason`, doing nothing yet. */
export function emptyContentAt(transaction: Id, reason: string): Content {
  return {
    transaction,
    reason,
    transfers: [],
    starts: [],
    changes: [],
    declarations: [],
    keyings: [],
    actionFacts: [],
    links: { steps: [], begun: [] },
    grants: [],
    call: null,
  };
}

/** A new content under a fresh transaction id, for `reason`, doing nothing yet. */
export function emptyContent(reason: string): Content {
  return emptyContentAt(issueId(), reason);
}
