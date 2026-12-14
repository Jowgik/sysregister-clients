"""The stored body of a kind's class (crates/unit/src/shelf.rs `Body::put`; records.rs, transactions.rs).

The bytes a declared kind carries, and the Agent kind a founding carries. The engine's encoder is the one owner of each; these are
written from it field for field and held equal to the bytes it writes by the byte check. A class this file does not write is not
offered: no function takes a class by number.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import IntEnum
from typing import Literal

from .base import SregError
from .ids import Id
from .put import Put
from .rules import Rule, fact_type_word_number, put_rules


class KindClass(IntEnum):
    """The class numbers (`Class`)."""

    ENTITY = 1
    MEMBERSHIP = 2
    OPERATION = 3
    TRANSACTION = 4
    AGENT = 5
    TRIGGER = 6


Access = Literal["open", "closed"]
Sensitivity = Literal["sensitive", "not_sensitive"]


class KindMalformed(SregError):
    """A kind's body that cannot be written as the engine writes it."""

    def __init__(self, why: str) -> None:
        super().__init__(f"the kind's body cannot be written: {why}")
        self.why = why


def _access_number(access: Access) -> int:
    return 1 if access == "open" else 2


def _sensitivity_number(mark: Sensitivity) -> int:
    return 1 if mark == "sensitive" else 2


def _by_bytes(text: str) -> bytes:
    """UTF-8 byte order, the order Rust's `String` compares in."""
    return text.encode("utf-8")


@dataclass(frozen=True)
class Marked:
    """An attribute a kind describes, with whether it is personal data."""

    attribute: Id
    mark: Sensitivity


@dataclass(frozen=True)
class Step:
    """A step from a state to another."""

    source: str
    target: str


@dataclass(frozen=True)
class Facets:
    """The part of a unit kind that states: the attribute its state is stated by, the state a unit starts in, the facts and the steps."""

    state: Id
    first: str
    attributes: tuple[Marked, ...] = ()
    steps: tuple[Step, ...] = ()
    unique: tuple[Id, ...] = ()
    """The attributes unique by their exact value."""
    unique_ignoring_case: tuple[Id, ...] = ()
    """The attributes unique ignoring case, under the folding table the engine pins for a new declaration (`FoldTable::LATEST`)."""


COMPARISON_EXACT = 1
COMPARISON_IGNORING_CASE = 2
FOLD_LATEST = 2
"""The case numbers of `Comparison` and the number of `FoldTable::Latin1`, the table a new declaration pins (crates/unit/src/unique.rs)."""


def _put_marks(put: Put, described: dict[Id, Sensitivity]) -> None:
    put.count(len(described))
    for attribute in sorted(described):
        put.id(attribute).number(_sensitivity_number(described[attribute]))


def _described(first: tuple[Id, Sensitivity] | None, attributes: tuple[Marked, ...]) -> dict[Id, Sensitivity]:
    described: dict[Id, Sensitivity] = {} if first is None else {first[0]: first[1]}
    for each in attributes:
        if each.attribute in described:
            raise KindMalformed(f"the attribute {each.attribute} is described twice")
        described[each.attribute] = each.mark
    return described


def _put_facets(put: Put, facets: Facets, mark: Sensitivity) -> None:
    put.id(facets.state).text(facets.first)
    described = _described((facets.state, mark), facets.attributes)
    _put_marks(put, described)
    # The business date the kind marks, after the described facts: this writer marks none (`BusinessDate::Unmarked`, one no).
    put.yes_no(False)
    # The unique facts, after the business date and before the steps (`Facets::put`), each with its comparison: exact (case 1), or ignoring
    # case (case 2) with the folding table pinned with the version (`Comparison::put`).
    if set(facets.unique) & set(facets.unique_ignoring_case):
        raise KindMalformed("a unique attribute names two comparisons")
    unique = sorted(set(facets.unique) | set(facets.unique_ignoring_case))
    for attribute in unique:
        if attribute not in described:
            raise KindMalformed(f"the unique attribute {attribute} is not one the kind describes")
    put.count(len(unique))
    for attribute in unique:
        put.id(attribute)
        if attribute in facets.unique_ignoring_case:
            put.number(COMPARISON_IGNORING_CASE).number(FOLD_LATEST)
        else:
            put.number(COMPARISON_EXACT)
    reached: dict[str, set[str]] = {facets.first: set()}
    for step in facets.steps:
        leaving = reached.get(step.source)
        if leaving is None:
            raise KindMalformed(f"the step from {step.source} leaves a state no step or first state names")
        if step.target in leaving:
            raise KindMalformed(f"the step from {step.source} to {step.target} is stated twice")
        leaving.add(step.target)
        reached.setdefault(step.target, set())
    leavers = sorted(((source, targets) for source, targets in reached.items() if targets), key=lambda pair: _by_bytes(pair[0]))
    put.count(len(leavers))
    for source, targets in leavers:
        put.text(source).count(len(targets))
        for name in sorted(targets, key=_by_bytes):
            put.text(name)


def agent_body(access: Access, facets: Facets, mark: Sensitivity, rules: tuple[Rule, ...] = ()) -> bytes:
    """The Agent kind's body (`Agent::put`): access, facets, then its rules, in the order declared."""
    put = Put().number(_access_number(access))
    _put_facets(put, facets, mark)
    put_rules(put, rules)
    return put.done()


@dataclass(frozen=True)
class Undeclared:
    """An Entity whose units hold no value."""


@dataclass(frozen=True)
class ValueIn:
    """An Entity whose units may hold value in these measures with these sides."""

    measures: tuple[Id, ...]
    owe: bool
    hold: bool


Valued = Undeclared | ValueIn


def entity_body(access: Access, facets: Facets, mark: Sensitivity, valued: Valued, rules: tuple[Rule, ...] = ()) -> bytes:
    """The Entity kind's body (`Entity::put`): access, facets, what its units hold, then its rules."""
    put = Put().number(_access_number(access))
    _put_facets(put, facets, mark)
    match valued:
        case Undeclared():
            put.number(1)
        case ValueIn(measures, owe, hold):
            ordered = sorted(set(measures))
            if len(ordered) != len(measures):
                raise KindMalformed("a measure is named twice")
            put.number(2).count(len(ordered))
            for measure in ordered:
                put.id(measure)
            put.number(1 if owe else 2).number(1 if hold else 2)
    put_rules(put, rules)
    return put.done()


@dataclass(frozen=True)
class Unbounded:
    """A count with no upper bound."""


@dataclass(frozen=True)
class AtMost:
    most: int


@dataclass(frozen=True)
class Count:
    """How many a node or a member may have: at least `low`, and at most `high` or no bound."""

    low: int
    high: Unbounded | AtMost


def _put_count(put: Put, count: Count) -> None:
    put.count(count.low)
    match count.high:
        case Unbounded():
            put.number(1)
        case AtMost(most):
            if count.low > most:
                raise KindMalformed(f"a count of at least {count.low} and at most {most} holds no number")
            put.number(2).count(most)


@dataclass(frozen=True)
class MembershipRule:
    node_state: str
    member_state: str
    per_node: Count
    per_member: Count


@dataclass(frozen=True)
class MembershipKind:
    """A Membership kind: the states of its nodes and members, a count rule for every pair of them, and how it is judged."""

    access: Access
    state: Id
    mark: Sensitivity
    node_states: tuple[str, ...]
    member_states: tuple[str, ...]
    rules: tuple[MembershipRule, ...]
    direction: Literal["flat", "nested"]
    pairs: Literal["any", "once"]
    duplicates: Literal["allowed", "refused"]
    attributes: tuple[Marked, ...] = ()
    node_rules: tuple[Rule, ...] = field(default=())


def _state_set(states: tuple[str, ...], what: str) -> list[str]:
    if not states:
        raise KindMalformed(f"a membership kind names at least one {what} state")
    unique = set(states)
    if len(unique) != len(states):
        raise KindMalformed(f"a {what} state is named twice")
    return sorted(unique, key=_by_bytes)


def membership_body(kind: MembershipKind) -> bytes:
    """The Membership kind's body (`Membership::put`)."""
    nodes = _state_set(kind.node_states, "node")
    members = _state_set(kind.member_states, "member")
    held: dict[tuple[str, str], MembershipRule] = {}
    for rule in kind.rules:
        if rule.node_state not in nodes or rule.member_state not in members:
            raise KindMalformed(f"the rule for {rule.node_state} and {rule.member_state} names a state the kind does not")
        key = (rule.node_state, rule.member_state)
        if key in held:
            raise KindMalformed(f"the rule for {rule.node_state} and {rule.member_state} is stated twice")
        held[key] = rule
    put = Put().number(_access_number(kind.access)).id(kind.state).count(len(nodes))
    for state in nodes:
        put.text(state)
    put.count(len(members))
    for state in members:
        put.text(state)
    for node in nodes:
        for member in members:
            rule_held = held.get((node, member))
            if rule_held is None:
                raise KindMalformed(f"no rule for the node state {node} and the member state {member}")
            _put_count(put, rule_held.per_node)
            _put_count(put, rule_held.per_member)
    put.number(1 if kind.direction == "flat" else 2).number(1 if kind.pairs == "any" else 2).number(1 if kind.duplicates == "allowed" else 2)
    _put_marks(put, _described((kind.state, kind.mark), kind.attributes))
    put_rules(put, kind.node_rules)
    return put.done()


@dataclass(frozen=True)
class Source:
    parameter: str
    attribute: Id


@dataclass(frozen=True)
class TriggerCall:
    """A call of an operation kind by a trigger."""

    operation: str
    version: int
    target: Id
    stated: str
    sources: tuple[Source, ...]


@dataclass(frozen=True)
class Signed:
    """A trigger started by a signed act."""


@dataclass(frozen=True)
class DuePeriod:
    first: int
    every: int


@dataclass(frozen=True)
class DueFact:
    fact: Id


@dataclass(frozen=True)
class Scheduled:
    follows: str
    due: DuePeriod | DueFact
    calls: TriggerCall


@dataclass(frozen=True)
class Reacting:
    follows: str
    calls: TriggerCall


TriggerOrigin = Signed | Scheduled | Reacting


def _put_call(put: Put, call: TriggerCall) -> None:
    if not call.sources:
        raise KindMalformed("a trigger's call takes at least one source")
    sources = {each.parameter: each.attribute for each in call.sources}
    if len(sources) != len(call.sources):
        raise KindMalformed("a parameter is named twice")
    if call.stated not in sources:
        raise KindMalformed(f"the stated parameter {call.stated} is not a source")
    put.text(call.operation).number(call.version).id(call.target).text(call.stated).count(len(sources))
    for parameter in sorted(sources, key=_by_bytes):
        put.text(parameter).id(sources[parameter])


def trigger_body(origin: TriggerOrigin, attributes: tuple[Marked, ...]) -> bytes:
    """The Trigger kind's body (`Trigger::put`): its origin, then the facts its triggers describe by id."""
    put = Put()
    match origin:
        case Signed():
            put.number(1)
        case Scheduled(follows, due, calls):
            put.number(2).text(follows)
            match due:
                case DuePeriod(first, every):
                    if every < 1:
                        raise KindMalformed("a period is at least one microsecond")
                    put.number(1).number(first).number(every)
                case DueFact(fact):
                    put.number(2).id(fact)
            _put_call(put, calls)
        case Reacting(follows, calls):
            put.number(3).text(follows)
            _put_call(put, calls)
    marks = _described(None, attributes)
    _put_marks(put, marks)
    return put.done()


FactTypeName = Literal["time", "amount", "yes_no", "text", "bytes", "number", "decimal"]


@dataclass(frozen=True)
class FactParameter:
    name: str
    fact: FactTypeName


@dataclass(frozen=True)
class UnitParameter:
    name: str
    unit: str


OperationParameter = FactParameter | UnitParameter


@dataclass(frozen=True)
class BoundFact:
    """A fact a step states, its value the call's argument named `parameter`."""

    attribute: Id
    parameter: str


@dataclass(frozen=True)
class StartStep:
    unit: str
    kind: str
    facts: tuple[BoundFact, ...]


@dataclass(frozen=True)
class JoinStep:
    kind: str
    members: tuple[str, ...]
    facts: tuple[BoundFact, ...]
    node: str | None = None


@dataclass(frozen=True)
class TransferStep:
    measure: Id
    amount: str
    source: str
    target: str


@dataclass(frozen=True)
class StateStep:
    unit: str
    facts: tuple[BoundFact, ...]


@dataclass(frozen=True)
class RetractStep:
    unit: str
    facts: tuple[BoundFact, ...]


@dataclass(frozen=True)
class LeaveStep:
    unit: str
    node: str


OperationStep = StartStep | JoinStep | TransferStep | StateStep | RetractStep | LeaveStep

Grant = Literal["start", "state", "retract", "join", "leave", "move"]
_GRANT_NUMBER: dict[str, int] = {"start": 1, "state": 2, "retract": 3, "join": 4, "leave": 5, "move": 6}


@dataclass(frozen=True)
class OperationKind:
    """An Operation kind: its parameters, the primitive it is granted under, its steps, the facts it describes and its guards."""

    parameters: tuple[OperationParameter, ...]
    grant: Grant
    steps: tuple[OperationStep, ...]
    attributes: tuple[Marked, ...] = ()
    guards: tuple[Rule, ...] = ()


def _put_bound_facts(put: Put, facts: tuple[BoundFact, ...]) -> None:
    put.count(len(facts))
    for fact in facts:
        put.id(fact.attribute).text(fact.parameter)


def operation_body(kind: OperationKind) -> bytes:
    """The Operation kind's body (`Operation::put`): fact parameters, unit parameters, grant, steps, the facts it describes, then guards."""
    named: dict[str, OperationParameter] = {}
    for parameter in kind.parameters:
        if parameter.name in named:
            raise KindMalformed(f"the parameter {parameter.name} is named twice")
        named[parameter.name] = parameter
    ordered = sorted(named.values(), key=lambda each: _by_bytes(each.name))
    facts = [each for each in ordered if isinstance(each, FactParameter)]
    units = [each for each in ordered if isinstance(each, UnitParameter)]
    put = Put().count(len(facts))
    for fact_parameter in facts:
        put.text(fact_parameter.name).number(fact_type_word_number(fact_parameter.fact))
    put.count(len(units))
    for unit_parameter in units:
        put.text(unit_parameter.name).text(unit_parameter.unit)
    grant = _GRANT_NUMBER.get(kind.grant)
    if grant is None:
        raise KindMalformed(f"{kind.grant!r} is no grant")
    put.number(grant).count(len(kind.steps))
    for step in kind.steps:
        match step:
            case StartStep(unit, step_kind, step_facts):
                put.number(1).text(unit).text(step_kind)
                _put_bound_facts(put, step_facts)
            case JoinStep(join_kind, members, join_facts, node):
                if not members:
                    raise KindMalformed("a join names at least one member")
                put.number(2 if node is None else 7)
                if node is not None:
                    put.text(node)
                put.text(join_kind).count(len(members))
                for member in members:
                    put.text(member)
                _put_bound_facts(put, join_facts)
            case TransferStep(measure, amount, source, target):
                put.number(3).id(measure).text(amount).text(source).text(target)
            case StateStep(state_unit, state_facts):
                put.number(4).text(state_unit)
                _put_bound_facts(put, state_facts)
            case RetractStep(retract_unit, retract_facts):
                put.number(5).text(retract_unit)
                _put_bound_facts(put, retract_facts)
            case LeaveStep(leave_unit, node_name):
                put.number(6).text(leave_unit).text(node_name)
    _put_marks(put, _described(None, kind.attributes))
    put_rules(put, kind.guards)
    return put.done()


Effect = Literal["value", "fact", "membership"]
_EFFECT: dict[str, int] = {"value": 1, "fact": 2, "membership": 3}


def transaction_body(effects: tuple[Effect, ...], attributes: tuple[Marked, ...]) -> bytes:
    """The Transaction kind's body (`Transaction::put`): whole atomicity, the effects in number order, the facts it describes by id."""
    ordered = sorted(set(effects), key=lambda each: _EFFECT[each])
    if not ordered:
        raise KindMalformed("a transaction kind allows at least one effect")
    put = Put().number(1).count(len(ordered))
    for effect in ordered:
        put.number(_EFFECT[effect])
    _put_marks(put, _described(None, attributes))
    return put.done()
