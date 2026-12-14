"""The byte check (ADR 0005 sections 4 and 5).

The bytes the SDK writes for a wall's founding act and for each kind class's stored body equal, byte for byte, the bytes the engine's
own encoder wrote for the same input. crates/cli/tests/bytes.rs and crates/front/tests/bytes_rules.rs write them at test time to the
folder JOWGIK_BYTES_DIR names; nothing here is a typed expectation.
"""

from __future__ import annotations

from typing import cast

from sysregister.claim import Signer
from sysregister.creation import CreationInput, creation_bytes
from sysregister.fact import AmountValue, FactValue, NumberValue, TextValue, TimeValue
from sysregister.ids import Id, parse_id
from sysregister.key import OriginKey, Place
from sysregister.octets import from_base64, to_hex
from sysregister.rules import (
    ActAgentOperand,
    ActTimeOperand,
    AgentOfEarlierOperand,
    AmountSpanRuleValue,
    BoundsOperand,
    CheckOperand,
    ConstantOperand,
    CountOperand,
    FactOperand,
    FactRuleValue,
    FoldFunction,
    FoldOperand,
    Holder,
    HoldingOperand,
    IdentityOperand,
    IdRuleValue,
    Operand,
    Operator,
    PresentOperand,
    Rule,
    RuleFactType,
    RuleFilter,
    RuleValue,
    SpanOperand,
    SpanType,
    StatedOperand,
    TimeSpanRuleValue,
)
from sysregister.shelf import (
    Access,
    AtMost,
    BoundFact,
    Count,
    DueFact,
    DuePeriod,
    Effect,
    Facets,
    FactParameter,
    FactTypeName,
    Grant,
    JoinStep,
    LeaveStep,
    Marked,
    MembershipKind,
    MembershipRule,
    OperationKind,
    OperationParameter,
    OperationStep,
    Reacting,
    RetractStep,
    Scheduled,
    Sensitivity,
    Signed,
    Source,
    StartStep,
    StateStep,
    Step,
    TransferStep,
    TriggerCall,
    TriggerOrigin,
    Unbounded,
    Undeclared,
    UnitParameter,
    ValueIn,
    Valued,
    agent_body,
    entity_body,
    membership_body,
    operation_body,
    transaction_body,
    trigger_body,
)

from .support import Json, need, same_bytes, written

Obj = dict[str, Json]

HOLDERS: tuple[Holder, ...] = ("unit", "member", "node", "peer")
TYPES: tuple[RuleFactType, ...] = ("time", "amount", "yes_no", "text", "bytes", "number", "decimal")
OPERATORS: tuple[Operator, ...] = (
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
)
FOLDS: tuple[FoldFunction, ...] = ("sum", "minimum", "maximum", "distinct")


def obj(value: Json, what: str) -> Obj:
    if not isinstance(value, dict):
        raise AssertionError(f"{what} is not an object")
    return value


def items(value: Json, what: str) -> list[Json]:
    if not isinstance(value, list):
        raise AssertionError(f"{what} is not a list")
    return value


def text(of: Obj, name: str) -> str:
    found = of.get(name)
    if not isinstance(found, str):
        raise AssertionError(f"{name} is not text")
    return found


def whole(of: Obj, name: str) -> int:
    found = of.get(name)
    if isinstance(found, bool) or not isinstance(found, int):
        raise AssertionError(f"{name} is not a whole number")
    return found


def flag(of: Obj, name: str) -> bool:
    found = of.get(name)
    if not isinstance(found, bool):
        raise AssertionError(f"{name} is not a yes or no")
    return found


def texts(of: Obj, name: str) -> tuple[str, ...]:
    return tuple(text(obj(each, name), "value") for each in items(of.get(name), name))


def the_id(of: Obj, name: str) -> Id:
    return parse_id(text(of, name))


def one_of(word: str, names: tuple[str, ...], what: str) -> str:
    if word not in names:
        raise AssertionError(f"{what}: {word!r} is none of {', '.join(names)}")
    return word


def holder(word: str) -> Holder:
    return cast(Holder, one_of(word, HOLDERS, "a holder"))


def fact_type(word: str) -> RuleFactType:
    return cast(RuleFactType, one_of(word, TYPES, "a fact type"))


def marked(of: Obj) -> tuple[Marked, ...]:
    result: list[Marked] = []
    for each in items(of.get("attributes"), "attributes"):
        attribute = obj(each, "an attribute")
        mark: Sensitivity = "sensitive" if text(attribute, "mark") == "sensitive" else "not_sensitive"
        result.append(Marked(the_id(attribute, "attribute"), mark))
    return tuple(result)


def test_a_walls_founding_act_is_the_bytes_the_engine_writes_for_the_same_wall_key_and_ids() -> None:
    engine = obj(written("founding.json"), "founding.json")
    key = OriginKey(from_base64(text(engine, "secret")))
    assert to_hex(key.public_bytes) == to_hex(from_base64(text(engine, "public"))), "the same secret is the same public half"
    place = Place(the_id(engine, "wall"), the_id(engine, "origin"), the_id(engine, "key"), the_id(engine, "agent"))
    made = creation_bytes(CreationInput(place, Signer(key, place), the_id(engine, "transaction"), the_id(engine, "claim"), text(engine, "reason")))
    same_bytes(made, from_base64(text(engine, "command")), "the founding act")


def sensitivity_of(word: str) -> Sensitivity:
    match word:
        case "sensitive" | "not_sensitive":
            return word
    raise AssertionError(f"{word!r} is neither sensitive nor not_sensitive")


def effect_of(word: str) -> Effect:
    match word:
        case "value" | "fact" | "membership":
            return word
    raise AssertionError(f"{word!r} is none of value, fact or membership")


def fact_type_name(word: str) -> FactTypeName:
    match word:
        case "time" | "amount" | "yes_no" | "text" | "bytes" | "number" | "decimal":
            return word
    raise AssertionError(f"{word!r} is no fact type")


def access_of(of: Obj) -> Access:
    return "closed" if of.get("access") == "closed" else "open"


def grant_of(word: str) -> Grant:
    match word:
        case "start" | "state" | "retract" | "join" | "leave" | "move":
            return word
    raise AssertionError(f"the engine wrote a grant this test does not know: {word}")


def count_of(of: Obj) -> Count:
    low = whole(of, "low")
    if "at_most" in of:
        return Count(low, AtMost(whole(of, "at_most")))
    return Count(low, Unbounded())


def bound(of: Obj) -> tuple[BoundFact, ...]:
    return tuple(BoundFact(the_id(obj(fact, "a fact"), "attribute"), text(obj(fact, "a fact"), "parameter")) for fact in items(of.get("facts"), "facts"))


def operation_step(step: Obj) -> OperationStep:
    if "start" in step:
        of = obj(step["start"], "start")
        return StartStep(text(of, "unit"), text(of, "kind"), bound(of))
    if "join" in step:
        of = obj(step["join"], "join")
        node = text(of, "node") if "node" in of else None
        return JoinStep(text(of, "kind"), texts(of, "members"), bound(of), node)
    if "path" in step:
        of = obj(step["path"], "path")
        return TransferStep(the_id(of, "measure"), text(of, "amount"), text(of, "from"), text(of, "to"))
    if "state" in step:
        of = obj(step["state"], "state")
        return StateStep(text(of, "unit"), bound(of))
    if "retract" in step:
        of = obj(step["retract"], "retract")
        return RetractStep(text(of, "unit"), bound(of))
    of = obj(step["leave"], "leave")
    return LeaveStep(text(of, "unit"), text(of, "node"))


def trigger_call(of: Obj) -> TriggerCall:
    sources = tuple(Source(text(obj(source, "a source"), "parameter"), the_id(obj(source, "a source"), "attribute")) for source in items(of.get("sources"), "sources"))
    return TriggerCall(text(of, "operation"), whole(of, "version"), the_id(of, "target"), text(of, "stated"), sources)


def trigger_origin(named: Obj) -> TriggerOrigin:
    if "signed" in named:
        return Signed()
    if "scheduled" in named:
        scheduled = obj(named["scheduled"], "scheduled")
        if "period" in scheduled:
            period = obj(scheduled["period"], "period")
            due: DuePeriod | DueFact = DuePeriod(whole(period, "first"), whole(period, "every"))
        else:
            due = DueFact(the_id(scheduled, "fact"))
        return Scheduled(text(scheduled, "follows"), due, trigger_call(obj(scheduled["calls"], "calls")))
    reacting = obj(named["reacting"], "reacting")
    return Reacting(text(reacting, "follows"), trigger_call(obj(reacting["calls"], "calls")))


def test_each_kind_classs_stored_body_is_the_bytes_the_engine_writes_for_the_same_kind() -> None:
    cases = items(written("bodies.json"), "bodies.json") + items(written("operations.json"), "operations.json")
    assert len(cases) >= 12, "the engine wrote its bodies"
    for each in cases:
        case = obj(each, "a case")
        attributes = marked(case)
        wanted = from_base64(text(case, "body"))
        access = access_of(case)
        kind_class = text(case, "class")
        if kind_class == "transaction":
            effects = tuple(effect_of(word) for word in texts(case, "effects"))
            same_bytes(transaction_body(effects, attributes), wanted, "the Transaction body")
        elif kind_class == "membership":
            rules = tuple(
                MembershipRule(
                    text(obj(rule, "a rule"), "node_state"),
                    text(obj(rule, "a rule"), "member_state"),
                    count_of(obj(obj(rule, "a rule")["per_node"], "per_node")),
                    count_of(obj(obj(rule, "a rule")["per_member"], "per_member")),
                )
                for rule in items(case.get("rules"), "rules")
            )
            kind = MembershipKind(
                access=access,
                state=the_id(case, "state"),
                mark=sensitivity_of(text(case, "mark")),
                node_states=texts(case, "node_states"),
                member_states=texts(case, "member_states"),
                rules=rules,
                direction="nested" if text(case, "direction") == "nested" else "flat",
                pairs="once" if text(case, "pairs") == "once" else "any",
                duplicates="refused" if text(case, "duplicates") == "refused" else "allowed",
                attributes=attributes,
            )
            same_bytes(membership_body(kind), wanted, "the Membership body")
        elif kind_class == "operation":
            grant = grant_of(text(case, "grant"))
            steps = tuple(operation_step(obj(step, "a step")) for step in items(case.get("steps"), "steps"))
            parameters: list[OperationParameter] = []
            for parameter in items(case.get("parameters"), "parameters"):
                named = obj(parameter, "a parameter")
                if "fact" in named:
                    parameters.append(FactParameter(text(named, "name"), fact_type_name(text(named, "fact"))))
                else:
                    parameters.append(UnitParameter(text(named, "name"), text(named, "unit")))
            operation = OperationKind(tuple(parameters), grant, steps, attributes)
            same_bytes(operation_body(operation), wanted, "an Operation body")
        elif kind_class == "trigger":
            same_bytes(trigger_body(trigger_origin(obj(case["origin"], "origin")), attributes), wanted, "a Trigger body")
        else:
            facets = Facets(
                state=the_id(case, "state"),
                first=text(case, "first"),
                attributes=attributes,
                steps=tuple(Step(text(obj(step, "a step"), "from"), text(obj(step, "a step"), "to")) for step in items(case.get("steps"), "steps")),
            )
            mark = sensitivity_of(text(case, "mark"))
            if kind_class == "agent":
                same_bytes(agent_body(access, facets, mark), wanted, "the Agent body")
            elif kind_class == "entity":
                valued_of = obj(case["valued"], "valued")
                valued: Valued
                if "undeclared" in valued_of:
                    valued = Undeclared()
                else:
                    valued = ValueIn(tuple(parse_id(measure) for measure in texts(valued_of, "measures")), flag(valued_of, "owe"), flag(valued_of, "hold"))
                same_bytes(entity_body(access, facets, mark, valued), wanted, "an Entity body")
            else:
                raise AssertionError(f"the engine wrote a class this test does not know: {kind_class}")


def fact_value(of: Obj) -> FactValue:
    kind = one_of(text(of, "type"), TYPES, "a fact value's type")
    if kind == "time":
        return TimeValue(whole(of, "number"))
    if kind == "amount":
        return AmountValue(whole(of, "number"))
    if kind == "number":
        return NumberValue(whole(of, "number"))
    if kind == "text":
        return TextValue(text(of, "text"))
    raise AssertionError("the engine wrote a type this test has no case for")


def rule_value(of: Obj) -> RuleValue:
    if "fact" in of:
        return FactRuleValue(fact_value(obj(of["fact"], "fact")))
    if "id" in of:
        return IdRuleValue(the_id(of, "id"))
    if "amount_span" in of:
        span = obj(of["amount_span"], "amount_span")
        return AmountSpanRuleValue(whole(span, "start"), whole(span, "end"))
    span = obj(of["time_span"], "time_span")
    return TimeSpanRuleValue(whole(span, "start"), whole(span, "end"))


def rule_filter(of: Obj) -> RuleFilter:
    return RuleFilter(text(of, "kind") if "kind" in of else None, text(of, "state") if "state" in of else None)


def operand_of(value: Json) -> Operand:
    if value == "act_time":
        return ActTimeOperand()
    if value == "act_agent":
        return ActAgentOperand()
    of = obj(value, "an operand")
    if "fact" in of:
        fact = obj(of["fact"], "fact")
        return FactOperand(holder(text(fact, "holder")), the_id(fact, "attribute"), fact_type(text(fact, "type")))
    if "identity" in of:
        return IdentityOperand(holder(text(of, "identity")))
    if "constant" in of:
        return ConstantOperand(rule_value(obj(of["constant"], "constant")))
    if "span" in of:
        span = obj(of["span"], "span")
        span_type: SpanType = "amount" if text(span, "type") == "amount" else "time"
        return SpanOperand(holder(text(span, "holder")), the_id(span, "start"), the_id(span, "end"), span_type)
    if "bounds" in of:
        bounds = obj(of["bounds"], "bounds")
        return BoundsOperand(rule_value(obj(bounds["low"], "low")), rule_value(obj(bounds["high"], "high")))
    if "count" in of:
        return CountOperand(rule_filter(obj(of["count"], "count")))
    if "fold" in of:
        fold = obj(of["fold"], "fold")
        function = cast(FoldFunction, one_of(text(fold, "function"), FOLDS, "a fold"))
        return FoldOperand(function, the_id(fold, "attribute"), fact_type(text(fold, "type")), rule_filter(obj(fold["filter"], "filter")))
    if "present" in of:
        present = obj(of["present"], "present")
        return PresentOperand(holder(text(present, "holder")), the_id(present, "attribute"))
    if "check" in of:
        return CheckOperand(rule_of(of["check"]))
    if "stated" in of:
        return StatedOperand(the_id(of, "stated"))
    if "agent_of_earlier" in of:
        earlier = obj(of["agent_of_earlier"], "agent_of_earlier")
        return AgentOfEarlierOperand(holder(text(earlier, "holder")), the_id(earlier, "attribute"))
    holding = obj(of["holding"], "holding")
    return HoldingOperand(holder(text(holding, "holder")), the_id(holding, "measure"))


def rule_of(value: Json) -> Rule:
    of = obj(value, "a rule")
    operator = cast(Operator, one_of(text(of, "operator"), OPERATORS, "an operator"))
    return Rule(operand_of(of["left"]), operator, operand_of(of["right"]))


def rules_of(of: Obj, name: str) -> tuple[Rule, ...]:
    return tuple(rule_of(rule) for rule in items(of.get(name), name))


def test_a_kinds_rules_an_operations_guards_and_a_mods_body_are_the_bytes_the_engine_writes_for_the_same_inputs() -> None:
    cases = items(written("rules.json"), "rules.json")
    assert len(cases) == 5, "the engine wrote its five cases"
    checked = 0
    for each in cases:
        case = obj(each, "a case")
        wanted = from_base64(text(case, "body"))
        access = access_of(case)
        attributes = marked(case)
        kind_class = text(case, "class")
        if kind_class == "operation":
            parameters = tuple(FactParameter(text(obj(p, "a parameter"), "name"), fact_type_name(text(obj(p, "a parameter"), "fact"))) for p in items(case.get("parameters"), "parameters"))
            steps = tuple(StartStep(text(obj(obj(s, "a step")["start"], "start"), "unit"), text(obj(obj(s, "a step")["start"], "start"), "kind"), bound(obj(obj(s, "a step")["start"], "start"))) for s in items(case.get("steps"), "steps"))
            kind = OperationKind(parameters, "start", steps, attributes, rules_of(case, "guards"))
            same_bytes(operation_body(kind), wanted, "an Operation body with guards")
        elif kind_class == "membership":
            membership = MembershipKind(
                access=access,
                state=the_id(case, "state"),
                mark="not_sensitive",
                node_states=texts(case, "node_states"),
                member_states=texts(case, "member_states"),
                rules=tuple(
                    MembershipRule(
                        text(obj(rule, "a rule"), "node_state"),
                        text(obj(rule, "a rule"), "member_state"),
                        Count(whole(obj(obj(rule, "a rule")["per_node"], "per_node"), "low"), Unbounded()),
                        Count(whole(obj(obj(rule, "a rule")["per_member"], "per_member"), "low"), Unbounded()),
                    )
                    for rule in items(case.get("rules"), "rules")
                ),
                direction="flat",
                pairs="any",
                duplicates="allowed",
                attributes=attributes,
                node_rules=rules_of(case, "node_rules"),
            )
            same_bytes(membership_body(membership), wanted, "a Membership body with node rules")
        else:
            facets = Facets(
                state=the_id(case, "state"),
                first=text(case, "first"),
                attributes=attributes,
                steps=tuple(Step(text(obj(step, "a step"), "from"), text(obj(step, "a step"), "to")) for step in items(case.get("steps"), "steps")),
            )
            mark: Sensitivity = "sensitive" if text(case, "mark") == "sensitive" else "not_sensitive"
            if kind_class == "agent":
                same_bytes(agent_body(access, facets, mark, rules_of(case, "rules")), wanted, "an Agent body with rules")
            else:
                same_bytes(entity_body(access, facets, mark, Undeclared(), rules_of(case, "rules")), wanted, "a Mod's body" if "mod" in case else "an Entity body with rules")
        checked += 1
    assert checked == 5


def test_the_bytes_folder_is_named_by_the_environment() -> None:
    assert need("JOWGIK_BYTES_DIR") != ""

