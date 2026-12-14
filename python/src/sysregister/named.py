"""Units written and read by kind and fact names (crates/front/src/byname.rs; ADR 0005 section 5).

A developer writes `{"status": "draft", "price": 500}`; the engine states facts by attribute ids. The front turns a body written with
names into the body the engine reads (`POST /v1/walls/{wall}/acts/named`), and the developer signs the text it answers, so the front
holds no secret and signs nothing. This file writes the body the developer's call stands for, reads the front's translation and checks
its hash, and reads a unit's answer by name.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass

from .body import Written, body_hash, empty_body, print_body
from .command import Operation
from .declaration import limits_name
from .definitions import Defined, declaration_of
from .base import SregError
from .fact import FactValue, Stance, decode_value, stance_of
from .fields import Fields
from .ids import Id, parse_id
from .names import attribute_of
from .octets import I64_LEAST, I64_MOST, from_base64


@dataclass(frozen=True)
class Amount:
    """An amount in minor units (cents, paisa)."""

    minor: int


@dataclass(frozen=True)
class Time:
    """A time in microseconds since 1970."""

    micros: int


@dataclass(frozen=True)
class Decimal:
    """A decimal as its text, such as "12.50"."""

    text: str


TypedInput = Amount | Time | Decimal

FactInput = str | bool | int | bytes | TypedInput
"""What a developer gives for a fact: a text, a yes or no, a whole number, bytes, or a value they named the type of."""


class FactValueMismatch(SregError):
    """A value is given for a fact in a type other than the one the definitions declare the fact as."""

    def __init__(self, fact: str, declared: str, given: str) -> None:
        super().__init__(f"the fact {fact} is declared as {declared} in the definitions, and {given} was given")
        self.fact = fact
        self.declared = declared
        self.given = given


class FactValueUnwritable(SregError):
    """A value the body cannot hold."""

    def __init__(self, fact: str, why: str) -> None:
        super().__init__(f"the value of the fact {fact} cannot be written: {why}")
        self.fact = fact
        self.why = why


class FactNamesNeeded(SregError):
    """No fact names were given for a read and the definitions the client holds name no such kind."""

    def __init__(self, kind: str) -> None:
        super().__init__(f"no fact names were given and the definitions the client holds name no kind {kind}: give the names to read")
        self.kind = kind


class TranslationHashWrong(SregError):
    """The front's translated body does not hash to the hash it answered."""

    def __init__(self) -> None:
        super().__init__("the front's translated body does not hash to the hash it answered; the act is not signed")


def _whole(fact: str, given: int) -> int:
    if given < I64_LEAST or given > I64_MOST:
        raise FactValueUnwritable(fact, "a whole number is held in 64 bits")
    return given


def body_value_of(name: str, given: FactInput, declared: str | None) -> dict[str, object]:
    """The body's value of what the developer gave for the fact `name`: typed by the definitions when they declare the fact, by its Python type otherwise."""
    match given:
        case Amount(minor):
            if declared is not None and declared != "amount":
                raise FactValueMismatch(name, declared, "amount")
            return {"type": "amount", "value": _whole(name, minor)}
        case Time(micros):
            if declared is not None and declared != "time":
                raise FactValueMismatch(name, declared, "time")
            return {"type": "time", "value": _whole(name, micros)}
        case Decimal(text):
            if declared is not None and declared != "decimal":
                raise FactValueMismatch(name, declared, "decimal")
            return {"type": "decimal", "value": text}
        case bool():
            if declared is None or declared == "yes_no":
                return {"type": "yes_no", "value": given}
            raise FactValueMismatch(name, declared, "a yes or no")
        case str():
            if declared is None or declared == "text":
                return {"type": "text", "value": given}
            if declared == "decimal":
                return {"type": "decimal", "value": given}
            raise FactValueMismatch(name, declared, "text")
        case int():
            whole = _whole(name, given)
            if declared is None or declared == "number":
                return {"type": "number", "value": whole}
            if declared == "amount":
                return {"type": "amount", "value": whole}
            if declared == "time":
                return {"type": "time", "value": whole}
            raise FactValueMismatch(name, declared, "a whole number")
        case bytes():
            if declared is None or declared == "bytes":
                return {"type": "bytes", "value": list(given)}
            raise FactValueMismatch(name, declared, "bytes")


def facts_of(facts: Mapping[str, FactInput], defined: Defined | None, stance: Stance = "assert") -> list[dict[str, object]]:
    """The facts of a body's part by name, each value typed by the definitions when they declare the fact, each stated with `stance`."""
    written: list[dict[str, object]] = []
    for name, given in facts.items():
        declaration = None if defined is None else declaration_of(defined, attribute_of(defined.project, name))
        declared = None if declaration is None else limits_name(declaration.limits)
        written.append({"name": name, "value": body_value_of(name, given, declared), "stance": stance})
    return written


def start_part(kind: str, facts: Mapping[str, FactInput], defined: Defined | None) -> dict[str, object]:
    """One unit a body starts: its kind by name and its facts."""
    return {"kind": kind, "facts": facts_of(facts, defined)}


def change_part(unit: Id, facts: Mapping[str, FactInput], defined: Defined | None, stance: Stance = "assert") -> dict[str, object]:
    """One unit a body changes: the facts it states, or takes back when `stance` is retract."""
    return {"target": {"unit": unit}, "facts": facts_of(facts, defined, stance)}


def read_part(unit: Id, version: int) -> dict[str, object]:
    """The version of a unit the act read before it asked: the engine refuses the act, JG1390, when the unit has moved past it."""
    return {"unit": unit, "version": version}


def start_body(reason: str, kind: str, facts: Mapping[str, FactInput], defined: Defined | None) -> Written:
    """A body that starts one unit of `kind` stating `facts`; its operation is Start."""
    body = empty_body(reason)
    body["starts"] = [start_part(kind, facts, defined)]
    return Written(print_body(body), Operation.START)


def change_body(reason: str, unit: Id, facts: Mapping[str, FactInput], defined: Defined | None, expect: int | None = None) -> Written:
    """A body that states `facts` of the unit `unit`; its operation is State. With `expect`, it names the version of the unit it read."""
    body = empty_body(reason)
    body["changes"] = [change_part(unit, facts, defined)]
    if expect is not None:
        body["reads"] = [read_part(unit, expect)]
    return Written(print_body(body), Operation.STATE)


@dataclass(frozen=True)
class Translated:
    """The front's translation of a body written with names."""

    body: str
    """The body as the engine reads it. The exact text the act is signed over."""
    hash: bytes


def translated_of(fields: Fields) -> Translated:
    """The answer of `POST /v1/walls/{wall}/acts/named`, its hash checked against its text here."""
    body = fields.text("body")
    digest = from_base64(fields.text("hash"))
    if digest != body_hash(body):
        raise TranslationHashWrong()
    return Translated(body, digest)


@dataclass(frozen=True)
class StatedFact:
    """A fact the unit states now: its value and the transaction that stated it."""

    name: str
    value: FactValue
    transaction: Id


@dataclass(frozen=True)
class UnstatedFact:
    """A fact the unit states none of."""

    name: str


NamedFactState = StatedFact | UnstatedFact


@dataclass(frozen=True)
class NamedVersionFact:
    """One fact a version of the unit states or takes back, by the name it was asked as."""

    name: str
    value: FactValue
    stance: Stance
    line: int


@dataclass(frozen=True)
class NamedVersion:
    """One version of the unit: its number, the transaction that made it, its time in microseconds and the asked facts it states."""

    version: int
    transaction: Id
    time: int
    facts: tuple[NamedVersionFact, ...]


@dataclass(frozen=True)
class NamedUnit:
    """A unit read by fact names: its kind and the kind's version, each name asked and every version of the unit."""

    unit: Id
    kind: str
    kind_version: int
    facts: tuple[NamedFactState, ...]
    versions: tuple[NamedVersion, ...]


def _named_fact_of(fields: Fields) -> NamedFactState:
    name = fields.text("name")
    if not fields.boolean("stated"):
        return UnstatedFact(name)
    return StatedFact(name, decode_value(fields.number("value_type"), from_base64(fields.text("value"))), parse_id(fields.text("transaction")))


def named_unit_of(fields: Fields) -> NamedUnit:
    """The answer of `POST /v1/walls/{wall}/units/{unit}/named`, read by its fields."""
    return NamedUnit(
        unit=parse_id(fields.text("unit")),
        kind=fields.text("kind"),
        kind_version=fields.number("kind_version"),
        facts=tuple(_named_fact_of(each) for each in fields.entries("facts")),
        versions=tuple(
            NamedVersion(
                version=each.number("version"),
                transaction=parse_id(each.text("transaction")),
                time=each.number("time"),
                facts=tuple(
                    NamedVersionFact(
                        fact.text("name"),
                        decode_value(fact.number("value_type"), from_base64(fact.text("value"))),
                        stance_of(fact.number("stance")),
                        fact.number("line"),
                    )
                    for fact in each.entries("facts")
                ),
            )
            for each in fields.entries("versions")
        ),
    )


@dataclass(frozen=True)
class KindUnit:
    unit: Id
    kind: str
    version: int
    transaction: Id


@dataclass(frozen=True)
class KindUnits:
    kind: str
    units: tuple[KindUnit, ...]


def kind_units_of(fields: Fields) -> KindUnits:
    """The answer of `GET /v1/walls/{wall}/units?kind={name}`."""
    return KindUnits(
        fields.text("kind"),
        tuple(
            KindUnit(parse_id(each.text("unit")), each.text("kind"), each.number("version"), parse_id(each.text("transaction")))
            for each in fields.entries("units")
        ),
    )
