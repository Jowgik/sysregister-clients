"""The trigger atom in the definitions file (crates/front/src/trigger_def.rs).

A trigger kind is written by its name, its origin and the facts a trigger of it states. The origin is signed, scheduled or reacting; the
caused two name the unit kind they follow and what each firing calls: an Operation kind by name (the file holds no version, deploy pins
it), the fact the act states, the parameter it states it as and one source fact per parameter. The SDK writes the kind as the front reads it
and reads a kind the front's file holds; every judgement of the kind (a fact the project does not declare, an operation deploy holds no
version of, a call the wall's kinds refuse) is the front's and the engine's, with their own codes.
"""

from __future__ import annotations

import json
from dataclasses import dataclass

from .base import SregError
from .exactjson import Exact, parse_exact


class TriggerKindUnreadable(SregError):
    """The kind is not the shape the SDK reads: the field named is absent, of another type or a word it does not take."""

    def __init__(self, field: str, why: str) -> None:
        super().__init__(f"the trigger kind's {field}: {why}")
        self.field = field


@dataclass(frozen=True)
class TriggerFact:
    """A fact a trigger kind lists: a fact the project declares by name, and whether it is personal data."""

    name: str
    sensitive: bool


@dataclass(frozen=True)
class DuePeriod:
    """The kind's own due time: first due at `first`, again each `period`, both in microseconds."""

    first: int
    period: int


@dataclass(frozen=True)
class DueFact:
    """The time each unit states as its fact `name`."""

    name: str


@dataclass(frozen=True)
class TriggerSource:
    """Which parameter of the operation a fact of the followed kind supplies."""

    parameter: str
    fact: str


@dataclass(frozen=True)
class TriggerCall:
    """What each firing calls: an Operation kind by name, the fact the act states, the parameter, and a source per parameter."""

    operation: str
    target: str
    stated: str
    sources: tuple[TriggerSource, ...]


@dataclass(frozen=True)
class Signed:
    """A key signs the trigger."""


@dataclass(frozen=True)
class Scheduled:
    """The writer starts it for each unit of the kind `follows` whose due time has come."""

    follows: str
    due: DuePeriod | DueFact
    calls: TriggerCall


@dataclass(frozen=True)
class Reacting:
    """The writer starts it after an applied act changed a unit of the kind `follows`."""

    follows: str
    calls: TriggerCall


@dataclass(frozen=True)
class TriggerKind:
    """One trigger kind of the definitions file."""

    name: str
    origin: Signed | Scheduled | Reacting
    facts: tuple[TriggerFact, ...]


def _call_json(calls: TriggerCall) -> dict[str, object]:
    return {
        "operation": calls.operation,
        "target": calls.target,
        "stated": calls.stated,
        "sources": [{"parameter": source.parameter, "fact": source.fact} for source in calls.sources],
    }


def _due_json(due: DuePeriod | DueFact) -> dict[str, object]:
    if isinstance(due, DuePeriod):
        return {"type": "period", "first": due.first, "period": due.period}
    return {"type": "fact", "name": due.name}


def _origin_json(origin: Signed | Scheduled | Reacting) -> dict[str, object]:
    if isinstance(origin, Signed):
        return {"type": "signed"}
    if isinstance(origin, Scheduled):
        return {"type": "scheduled", "follows": origin.follows, "due": _due_json(origin.due), "calls": _call_json(origin.calls)}
    return {"type": "reacting", "follows": origin.follows, "calls": _call_json(origin.calls)}


def write_trigger_kind(kind: TriggerKind) -> str:
    """The JSON text of the kind, as the front's file holds a trigger kind: whole numbers written exactly, every field present."""
    facts = [{"name": fact.name, "sensitive": fact.sensitive} for fact in kind.facts]
    return json.dumps({"name": kind.name, "origin": _origin_json(kind.origin), "facts": facts}, separators=(",", ":"))


def _object(where: str, value: Exact) -> dict[str, Exact]:
    if not isinstance(value, dict):
        raise TriggerKindUnreadable(where, "is not an object")
    return value


def _member(where: str, members: dict[str, Exact], name: str) -> Exact:
    if name not in members:
        raise TriggerKindUnreadable(f"{where}.{name}", "is missing")
    return members[name]


def _text(where: str, members: dict[str, Exact], name: str) -> str:
    found = _member(where, members, name)
    if not isinstance(found, str):
        raise TriggerKindUnreadable(f"{where}.{name}", "is not text")
    return found


def _whole(where: str, members: dict[str, Exact], name: str) -> int:
    found = _member(where, members, name)
    if isinstance(found, bool) or not isinstance(found, int):
        raise TriggerKindUnreadable(f"{where}.{name}", "is not a whole number")
    return found


def _list(where: str, members: dict[str, Exact], name: str) -> list[Exact]:
    found = _member(where, members, name)
    if not isinstance(found, list):
        raise TriggerKindUnreadable(f"{where}.{name}", "is not a list")
    return found


def _call_of(where: str, value: Exact) -> TriggerCall:
    members = _object(where, value)
    sources: list[TriggerSource] = []
    for at, each in enumerate(_list(where, members, "sources")):
        place = f"{where}.sources[{at}]"
        source = _object(place, each)
        sources.append(TriggerSource(_text(place, source, "parameter"), _text(place, source, "fact")))
    return TriggerCall(_text(where, members, "operation"), _text(where, members, "target"), _text(where, members, "stated"), tuple(sources))


def _due_of(where: str, value: Exact) -> DuePeriod | DueFact:
    members = _object(where, value)
    kind = _text(where, members, "type")
    if kind == "period":
        return DuePeriod(_whole(where, members, "first"), _whole(where, members, "period"))
    if kind == "fact":
        return DueFact(_text(where, members, "name"))
    raise TriggerKindUnreadable(f"{where}.type", "is not period or fact")


def _origin_of(where: str, value: Exact) -> Signed | Scheduled | Reacting:
    members = _object(where, value)
    kind = _text(where, members, "type")
    if kind == "signed":
        return Signed()
    if kind == "scheduled":
        return Scheduled(
            _text(where, members, "follows"),
            _due_of(f"{where}.due", _member(where, members, "due")),
            _call_of(f"{where}.calls", _member(where, members, "calls")),
        )
    if kind == "reacting":
        return Reacting(_text(where, members, "follows"), _call_of(f"{where}.calls", _member(where, members, "calls")))
    raise TriggerKindUnreadable(f"{where}.type", "is not signed, scheduled or reacting")


def read_trigger_kind(text: str) -> TriggerKind:
    """The trigger kind the JSON text holds, every whole number read exactly."""
    members = _object("kind", parse_exact(text))
    facts: list[TriggerFact] = []
    for at, each in enumerate(_list("kind", members, "facts")):
        place = f"kind.facts[{at}]"
        fact = _object(place, each)
        sensitive = _member(place, fact, "sensitive")
        if not isinstance(sensitive, bool):
            raise TriggerKindUnreadable(f"{place}.sensitive", "is not true or false")
        facts.append(TriggerFact(_text(place, fact, "name"), sensitive))
    return TriggerKind(_text("kind", members, "name"), _origin_of("kind.origin", _member("kind", members, "origin")), tuple(facts))
