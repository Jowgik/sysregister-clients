// The developer's signed JSON body (ADR 0004, ADR 0005 section 5; crates/engine/src/body.rs): an act written as JSON naming every part,
// each list present even when empty, and nothing else. The engine translates it once into the command it runs, so the stored command's
// bytes, the declarations, the starts, the changes, the transfers, the joins, the keys and every other list have one owner, the
// engine's parser, and the SDK writes no binary form of them. The claim signs the leaf of the body's exact bytes (`Written::hash_of`),
// and the act is sent as the same text.

import { Operation } from "./command.js";
import { Domain, field, leaf } from "./leaf.js";
import { utf8 } from "./octets.js";

const BODY_TAG = "jowgik.body.hash.1";

/** A fact's value as the body writes it: the type's name and its content (`ValueBody`). A decimal is its text, bytes are their numbers. */
export type BodyValue =
  | { readonly type: "time"; readonly value: number }
  | { readonly type: "amount"; readonly value: number }
  | { readonly type: "yes_no"; readonly value: boolean }
  | { readonly type: "text"; readonly value: string }
  | { readonly type: "bytes"; readonly value: readonly number[] }
  | { readonly type: "number"; readonly value: number }
  | { readonly type: "decimal"; readonly value: string };

export interface BodyFact {
  readonly attribute: string;
  readonly value: BodyValue;
  readonly stance: "assert" | "retract";
}

export interface BodyActFact {
  readonly attribute: string;
  readonly value: BodyValue;
}

export type BodyMember = { readonly unit: string } | { readonly node: string };

export type BodyLimits =
  | { readonly type: "time"; readonly earliest: number; readonly latest: number }
  | { readonly type: "amount"; readonly least: number; readonly most: number }
  | { readonly type: "yes_no"; readonly low: number; readonly high: number }
  | { readonly type: "text"; readonly shortest: number; readonly longest: number; readonly format: readonly ("digit" | "letter" | "space" | "punctuation")[]; readonly choices: "any" | { readonly only: readonly string[] } }
  | { readonly type: "bytes"; readonly shortest: number; readonly longest: number }
  | { readonly type: "number"; readonly least: number; readonly most: number }
  | { readonly type: "decimal"; readonly scale: number; readonly least: number; readonly most: number };

export type BodyDeclaration = { readonly fact: { readonly attribute: string; readonly limits: BodyLimits; readonly required: boolean } } | { readonly measure: string };

export interface BodyKindDeclared {
  readonly class: number;
  readonly name: string;
  readonly version: number;
  /** The class body in the engine's stored encoding (`unit::shelf::Body`), as numbers. */
  readonly body: readonly number[];
}

export interface BodyNodeBegun {
  readonly first: BodyMember;
  readonly others: readonly BodyMember[];
  readonly facts: readonly BodyActFact[];
  readonly kind: { readonly name: string; readonly version: number };
}

export type BodyUnder = "generic" | { readonly kind: { readonly name: string; readonly version: number } };

export type BodyGrant = "start" | "state" | "retract" | "join" | "leave" | "move" | "declare" | "end" | "found" | "begin_key" | "end_key";

export type BodyCall =
  | "nothing"
  | {
      readonly kind: {
        readonly name: string;
        readonly version: number;
        readonly grant: BodyGrant;
        readonly arguments: readonly { readonly parameter: string; readonly value: BodyValue }[];
        readonly units: readonly { readonly parameter: string; readonly unit: string }[];
      };
    };

/** Every part of a body, in the order the engine's parser lists them (`Body`). */
export interface DeveloperBody {
  readonly declarations: readonly BodyDeclaration[];
  readonly kinds_declared: readonly BodyKindDeclared[];
  readonly nodes_begun: readonly BodyNodeBegun[];
  readonly reason: string;
  readonly transfers: readonly { readonly measure: string; readonly amount: number; readonly from: string; readonly to: string }[];
  readonly starts: readonly { readonly kind: string; readonly version: number; readonly facts: readonly BodyFact[] }[];
  readonly changes: readonly { readonly target: { readonly unit: string } | { readonly node: string }; readonly facts: readonly BodyFact[] }[];
  readonly reads: readonly { readonly unit: string; readonly version: number }[];
  readonly joins: readonly { readonly member: BodyMember; readonly node: string }[];
  readonly leaves: readonly { readonly member: BodyMember; readonly node: string }[];
  readonly keys_begun: readonly { readonly agent: string; readonly public: readonly number[] }[];
  readonly keys_ended: readonly string[];
  readonly trigger_facts: readonly BodyActFact[];
  readonly trigger_under: BodyUnder;
  readonly action_facts: readonly BodyActFact[];
  readonly transaction_facts: readonly BodyActFact[];
  readonly transaction_under: BodyUnder;
  readonly call: BodyCall;
}

/** A body that asks for nothing: its reason and every part present, empty. */
export function emptyBody(reason: string): DeveloperBody {
  return {
    declarations: [],
    kinds_declared: [],
    nodes_begun: [],
    reason,
    transfers: [],
    starts: [],
    changes: [],
    reads: [],
    joins: [],
    leaves: [],
    keys_begun: [],
    keys_ended: [],
    trigger_facts: [],
    trigger_under: "generic",
    action_facts: [],
    transaction_facts: [],
    transaction_under: "generic",
    call: "nothing",
  };
}

/** The hash a claim signs for a body's exact text: the leaf of its bytes under the body tag (`Written::hash_of`). */
export function bodyHash(text: string): Uint8Array {
  return leaf(Domain.Command, [field.text(BODY_TAG), field.bytes(utf8(text))]);
}

/** The body's operation cannot be told from its parts: it names none, or several (an act is one operation, design.md 4.2). */
export class BodyOperationNotOne extends Error {
  constructor(readonly named: readonly string[]) {
    super(`a body calls exactly one operation; this one names ${named.length === 0 ? "none" : named.join(", ")}`);
    this.name = "BodyOperationNotOne";
  }
}

const GRANTED: { readonly [grant in BodyGrant]: Operation } = {
  start: Operation.Start,
  state: Operation.State,
  retract: Operation.Retract,
  join: Operation.Join,
  leave: Operation.Leave,
  move: Operation.Transfer,
  declare: Operation.Declare,
  end: Operation.End,
  found: Operation.Create,
  begin_key: Operation.BeginKey,
  end_key: Operation.EndKey,
};

/** The one operation the body's parts do: the action its claim names. */
export function bodyOperation(body: DeveloperBody): Operation {
  const named = new Set<Operation>();
  if (body.starts.length > 0) {
    named.add(Operation.Start);
  }
  for (const change of body.changes) {
    for (const fact of change.facts) {
      named.add(fact.stance === "assert" ? Operation.State : Operation.Retract);
    }
  }
  if (body.transfers.length > 0) {
    named.add(Operation.Transfer);
  }
  if (body.declarations.length > 0 || body.kinds_declared.length > 0) {
    named.add(Operation.Declare);
  }
  if (body.joins.length > 0) {
    named.add(Operation.Join);
  }
  if (body.leaves.length > 0) {
    named.add(Operation.Leave);
  }
  if (body.keys_begun.length > 0) {
    named.add(Operation.BeginKey);
  }
  if (body.keys_ended.length > 0) {
    named.add(Operation.EndKey);
  }
  if (body.call !== "nothing") {
    named.add(GRANTED[body.call.kind.grant]);
  }
  const [only, ...rest] = [...named];
  if (only === undefined || rest.length > 0) {
    throw new BodyOperationNotOne([...named].map((each) => Operation[each]));
  }
  return only;
}
