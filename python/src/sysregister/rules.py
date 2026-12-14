"""A kind's rules (crates/operators/src/rule.rs, value.rs; crates/unit/src/rules.rs `Rules::put`).

The trailer of a kind's body: a count of rules and each rule as its left operand, its operator and its right operand. The engine's
encoder is the one owner of these bytes; this is written from it and held equal to the bytes it writes by the byte check. Whether a
rule is admitted is the engine's check when the kind is declared, not the SDK's.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

from .base import SregError
from .fact import FactValue, encode_value, fact_type_number
from .ids import Id
from .put import Put

Holder = Literal["unit", "member", "node", "peer"]
Operator = Literal[
    "equal",
    "not_equal",
    "less_than",
    "less_than_or_equal",
    "greater_than",
    "greater_than_or_equal",
    "between",
    "overlaps",
    "disjoint",
    "contains",
    "adjacent",
    "implies",
]
RuleFactType = Literal["time", "amount", "yes_no", "text", "bytes", "number", "decimal"]
FoldFunction = Literal["sum", "minimum", "maximum", "distinct"]
SpanType = Literal["time", "amount"]

_HOLDER: dict[str, int] = {"unit": 1, "member": 2, "node": 3, "peer": 4}
_OPERATOR: dict[str, int] = {
    "equal": 1,
    "not_equal": 2,
    "less_than": 3,
    "less_than_or_equal": 4,
    "greater_than": 5,
    "greater_than_or_equal": 6,
    "between": 7,
    "overlaps": 8,
    "disjoint": 9,
    "contains": 10,
    "adjacent": 11,
    "implies": 13,
}
_FACT_TYPE: dict[str, int] = {"time": 1, "amount": 2, "yes_no": 3, "text": 4, "bytes": 5, "number": 6, "decimal": 7}
_FOLD: dict[str, int] = {"sum": 1, "minimum": 2, "maximum": 3, "distinct": 4}
_SPAN: dict[str, int] = {"time": 1, "amount": 2}


class RuleWordUnknown(SregError):
    """A word a rule is written with that the engine does not number."""

    def __init__(self, what: str, word: str) -> None:
        super().__init__(f"{word!r} is no {what}")
        self.what = what
        self.word = word


def _numbered(table: dict[str, int], what: str, word: str) -> int:
    found = table.get(word)
    if found is None:
        raise RuleWordUnknown(what, word)
    return found


def fact_type_word_number(word: str) -> int:
    """The number of a fact type named by its word."""
    return _numbered(_FACT_TYPE, "fact type", word)


@dataclass(frozen=True)
class FactRuleValue:
    fact: FactValue


@dataclass(frozen=True)
class IdRuleValue:
    id: Id


@dataclass(frozen=True)
class TimeSpanRuleValue:
    start: int
    end: int


@dataclass(frozen=True)
class AmountSpanRuleValue:
    start: int
    end: int


RuleValue = FactRuleValue | IdRuleValue | TimeSpanRuleValue | AmountSpanRuleValue


@dataclass(frozen=True)
class RuleFilter:
    """Which units a count or a fold takes: of a kind, in a state, or any."""

    kind: str | None = None
    state: str | None = None


@dataclass(frozen=True)
class FactOperand:
    holder: Holder
    attribute: Id
    type: RuleFactType


@dataclass(frozen=True)
class IdentityOperand:
    holder: Holder


@dataclass(frozen=True)
class ActTimeOperand:
    pass


@dataclass(frozen=True)
class ConstantOperand:
    constant: RuleValue


@dataclass(frozen=True)
class SpanOperand:
    holder: Holder
    start: Id
    end: Id
    type: SpanType


@dataclass(frozen=True)
class BoundsOperand:
    low: RuleValue
    high: RuleValue


@dataclass(frozen=True)
class CountOperand:
    filter: RuleFilter


@dataclass(frozen=True)
class FoldOperand:
    function: FoldFunction
    attribute: Id
    type: RuleFactType
    filter: RuleFilter


@dataclass(frozen=True)
class PresentOperand:
    holder: Holder
    attribute: Id


@dataclass(frozen=True)
class CheckOperand:
    check: Rule


@dataclass(frozen=True)
class StatedOperand:
    stated: Id


@dataclass(frozen=True)
class ActAgentOperand:
    pass


@dataclass(frozen=True)
class AgentOfEarlierOperand:
    holder: Holder
    attribute: Id


@dataclass(frozen=True)
class HoldingOperand:
    holder: Holder
    measure: Id


Operand = (
    FactOperand
    | IdentityOperand
    | ActTimeOperand
    | ConstantOperand
    | SpanOperand
    | BoundsOperand
    | CountOperand
    | FoldOperand
    | PresentOperand
    | CheckOperand
    | StatedOperand
    | ActAgentOperand
    | AgentOfEarlierOperand
    | HoldingOperand
)


@dataclass(frozen=True)
class Rule:
    """A rule: its left operand, its operator and its right operand."""

    left: Operand
    operator: Operator
    right: Operand


def _put_value(put: Put, value: RuleValue) -> None:
    match value:
        case FactRuleValue(fact):
            put.number(1).number(fact_type_number(fact)).bytes(encode_value(fact))
        case IdRuleValue(identity):
            put.number(2).id(identity)
        case TimeSpanRuleValue(start, end):
            put.number(3).number(start).number(end)
        case AmountSpanRuleValue(start, end):
            put.number(4).number(start).number(end)


def _put_filter(put: Put, rule_filter: RuleFilter) -> None:
    for condition in (rule_filter.kind, rule_filter.state):
        if condition is None:
            put.number(1)
        else:
            put.number(2).text(condition)


def _put_operand(put: Put, operand: Operand) -> None:
    match operand:
        case ActTimeOperand():
            put.number(3)
        case ActAgentOperand():
            put.number(12)
        case FactOperand(holder, attribute, fact_type):
            put.number(1).number(_numbered(_HOLDER, "holder", holder)).id(attribute).number(_numbered(_FACT_TYPE, "fact type", fact_type))
        case IdentityOperand(holder):
            put.number(2).number(_numbered(_HOLDER, "holder", holder))
        case ConstantOperand(constant):
            put.number(4)
            _put_value(put, constant)
        case SpanOperand(holder, start, end, span_type):
            put.number(5).number(_numbered(_HOLDER, "holder", holder)).id(start).id(end).number(_numbered(_SPAN, "span type", span_type))
        case BoundsOperand(low, high):
            put.number(6)
            _put_value(put, low)
            _put_value(put, high)
        case CountOperand(count_filter):
            put.number(7)
            _put_filter(put, count_filter)
        case FoldOperand(function, attribute, fact_type, fold_filter):
            put.number(8).number(_numbered(_FOLD, "fold", function)).id(attribute).number(_numbered(_FACT_TYPE, "fact type", fact_type))
            _put_filter(put, fold_filter)
        case PresentOperand(holder, attribute):
            put.number(9).number(_numbered(_HOLDER, "holder", holder)).id(attribute)
        case CheckOperand(check):
            put.number(10)
            _put_rule(put, check)
        case StatedOperand(stated):
            put.number(11).id(stated)
        case AgentOfEarlierOperand(holder, attribute):
            put.number(13).number(_numbered(_HOLDER, "holder", holder)).id(attribute)
        case HoldingOperand(holder, measure):
            put.number(14).number(_numbered(_HOLDER, "holder", holder)).id(measure)


def _put_rule(put: Put, rule: Rule) -> None:
    _put_operand(put, rule.left)
    put.number(_numbered(_OPERATOR, "operator", rule.operator))
    _put_operand(put, rule.right)


def put_rules(put: Put, rules: tuple[Rule, ...]) -> None:
    """The rules as the trailer of a kind's body: their count, none included, then each rule in the order declared (`Rules::put`)."""
    put.count(len(rules))
    for rule in rules:
        _put_rule(put, rule)
