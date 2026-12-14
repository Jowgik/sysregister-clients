// A kind's rules (crates/operators/src/rule.rs, value.rs; crates/unit/src/rules.rs `Rules::put`): the trailer of a kind's body, a count
// of rules and each rule as its left operand, its operator and its right operand. The engine's encoder is the one owner of these
// bytes; this is written from it and held equal to the bytes it writes by the byte check (test/bytes.test.ts). Whether a rule is
// admitted (its operands' types, the attributes its kind describes) is the engine's check when the kind is declared, not the SDK's.

import { Put } from "./bytes.js";
import { encodeValue, factTypeNumber, FactValue } from "./fact.js";
import { Id } from "./id.js";

/** Whose fact an operand reads: the unit's own, the member's, the node's or the peer's (`Holder`). */
export type Holder = "unit" | "member" | "node" | "peer";

const HOLDER: { readonly [holder in Holder]: bigint } = { unit: 1n, member: 2n, node: 3n, peer: 4n };

/** The comparison of a rule (`Operator`), each by its number. */
export type Operator =
  | "equal"
  | "not_equal"
  | "less_than"
  | "less_than_or_equal"
  | "greater_than"
  | "greater_than_or_equal"
  | "between"
  | "overlaps"
  | "disjoint"
  | "contains"
  | "adjacent"
  | "implies";

const OPERATOR: { readonly [operator in Operator]: bigint } = {
  equal: 1n,
  not_equal: 2n,
  less_than: 3n,
  less_than_or_equal: 4n,
  greater_than: 5n,
  greater_than_or_equal: 6n,
  between: 7n,
  overlaps: 8n,
  disjoint: 9n,
  contains: 10n,
  adjacent: 11n,
  implies: 13n,
};

/** The type a rule reads a fact as: the names of the fact types (`FactType`). */
export type RuleFactType = "time" | "amount" | "yes_no" | "text" | "bytes" | "number" | "decimal";

const FACT_TYPE: { readonly [type in RuleFactType]: bigint } = { time: 1n, amount: 2n, yes_no: 3n, text: 4n, bytes: 5n, number: 6n, decimal: 7n };

/** A value a rule holds: a fact's value, an id, or a span of times or of amounts (`Value`). */
export type RuleValue =
  | { readonly fact: FactValue }
  | { readonly id: Id }
  | { readonly time_span: { readonly start: bigint; readonly end: bigint } }
  | { readonly amount_span: { readonly start: bigint; readonly end: bigint } };

/** Which units a count or a fold takes: of a kind, in a state, or any (`Filter`). */
export interface RuleFilter {
  readonly kind?: string;
  readonly state?: string;
}

/** An operand of a rule, each of the engine's fourteen cases by its number (`Operand`). */
export type Operand =
  | { readonly fact: { readonly holder: Holder; readonly attribute: Id; readonly type: RuleFactType } }
  | { readonly identity: Holder }
  | "act_time"
  | { readonly constant: RuleValue }
  | { readonly span: { readonly holder: Holder; readonly start: Id; readonly end: Id; readonly type: "time" | "amount" } }
  | { readonly bounds: { readonly low: RuleValue; readonly high: RuleValue } }
  | { readonly count: RuleFilter }
  | { readonly fold: { readonly function: "sum" | "minimum" | "maximum" | "distinct"; readonly attribute: Id; readonly type: RuleFactType; readonly filter: RuleFilter } }
  | { readonly present: { readonly holder: Holder; readonly attribute: Id } }
  | { readonly check: Rule }
  | { readonly stated: Id }
  | "act_agent"
  | { readonly agent_of_earlier: { readonly holder: Holder; readonly attribute: Id } }
  | { readonly holding: { readonly holder: Holder; readonly measure: Id } };

/** A rule: its left operand, its operator and its right operand (`Rule`). */
export interface Rule {
  readonly left: Operand;
  readonly operator: Operator;
  readonly right: Operand;
}

const FOLD = { sum: 1n, minimum: 2n, maximum: 3n, distinct: 4n } as const;
const SPAN = { time: 1n, amount: 2n } as const;

function putValue(put: Put, value: RuleValue): void {
  if ("fact" in value) {
    put.number(1n).number(factTypeNumber(value.fact)).bytes(encodeValue(value.fact));
  } else if ("id" in value) {
    put.number(2n).id(value.id);
  } else if ("time_span" in value) {
    put.number(3n).number(value.time_span.start).number(value.time_span.end);
  } else {
    put.number(4n).number(value.amount_span.start).number(value.amount_span.end);
  }
}

function putFilter(put: Put, filter: RuleFilter): void {
  for (const condition of [filter.kind, filter.state]) {
    if (condition === undefined) {
      put.number(1n);
    } else {
      put.number(2n).text(condition);
    }
  }
}

function putOperand(put: Put, operand: Operand): void {
  if (operand === "act_time") {
    put.number(3n);
  } else if (operand === "act_agent") {
    put.number(12n);
  } else if ("fact" in operand) {
    put.number(1n).number(HOLDER[operand.fact.holder]).id(operand.fact.attribute).number(FACT_TYPE[operand.fact.type]);
  } else if ("identity" in operand) {
    put.number(2n).number(HOLDER[operand.identity]);
  } else if ("constant" in operand) {
    put.number(4n);
    putValue(put, operand.constant);
  } else if ("span" in operand) {
    put.number(5n).number(HOLDER[operand.span.holder]).id(operand.span.start).id(operand.span.end).number(SPAN[operand.span.type]);
  } else if ("bounds" in operand) {
    put.number(6n);
    putValue(put, operand.bounds.low);
    putValue(put, operand.bounds.high);
  } else if ("count" in operand) {
    put.number(7n);
    putFilter(put, operand.count);
  } else if ("fold" in operand) {
    put.number(8n).number(FOLD[operand.fold.function]).id(operand.fold.attribute).number(FACT_TYPE[operand.fold.type]);
    putFilter(put, operand.fold.filter);
  } else if ("present" in operand) {
    put.number(9n).number(HOLDER[operand.present.holder]).id(operand.present.attribute);
  } else if ("check" in operand) {
    put.number(10n);
    putRule(put, operand.check);
  } else if ("stated" in operand) {
    put.number(11n).id(operand.stated);
  } else if ("agent_of_earlier" in operand) {
    put.number(13n).number(HOLDER[operand.agent_of_earlier.holder]).id(operand.agent_of_earlier.attribute);
  } else {
    put.number(14n).number(HOLDER[operand.holding.holder]).id(operand.holding.measure);
  }
}

function putRule(put: Put, rule: Rule): void {
  putOperand(put, rule.left);
  put.number(OPERATOR[rule.operator]);
  putOperand(put, rule.right);
}

/** The rules as the trailer of a kind's body: their count, none included, then each rule in the order declared (`Rules::put`). */
export function putRules(put: Put, rules: readonly Rule[]): void {
  put.count(rules.length);
  for (const rule of rules) {
    putRule(put, rule);
  }
}
