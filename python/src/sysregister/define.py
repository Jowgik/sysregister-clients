"""Definitions written in the developer's language (ADR 0005 section 5; founder, 2026-11-25: "JSON wire, SDKs generated from the contract, typed app
clients generated from each developer's kinds"; 2026-11-27: "a developer develops app using his language ... defines the tables and link with BE.
need change in tables? one migration. done.").

A kind is a class. Its fields are its facts: the annotation is the type of the value, `Annotated` carries the fact's limits, and a field with no
default is a required fact. `kind` makes the class a frozen keyword-only dataclass, so mypy checks `Note(status="draft", price=500)`: a wrong fact
name, a wrong value type and a missing required fact are refused by the checker. The one JSON text the front's parser reads
(crates/front/src/definitions.rs) is made from the classes, byte for byte the text sdk/typescript/src/define.ts makes for the same kinds.

    @kind(atom="entity", access="open")
    class Note:
        status: Annotated[Literal["draft", "published"], StateText(shortest=1, longest=20, first="draft", steps=(("draft", "published"),))]
        price: Annotated[int | None, Amount(least=0, most=100_000_000)] = None

    text = definitions(Note)
    db.deploy(text, "sandbox")

A text fact that is a state is a `StateText`, so a state is a text by construction; the values a text takes are the `Literal` it is annotated with.
What mypy does not hold, and the decorator refuses when the class is made: a kind with no state or with two, a field with no limits, and a text
fact whose annotation is no `str` or `Literal`. What stays for the front: a fact's name malformed, a name two kinds give different limits, and
every limit the engine's declaration unit refuses.
"""

from __future__ import annotations

import json
import types
from collections.abc import Callable, Sequence
from dataclasses import MISSING, dataclass, fields, is_dataclass
from typing import Annotated, Literal, TypeVar, assert_never, dataclass_transform, get_args, get_origin, get_type_hints

from .base import SregError

TextWord = Literal["digit", "letter", "space", "punctuation"]
Atom = Literal["entity", "agent"]
Access = Literal["open", "closed"]

CLASS_ORDER: tuple[TextWord, ...] = ("digit", "letter", "space", "punctuation")
"""The classes in the one order the file is written in, so the same limits are the same bytes whatever order they were given in."""


class DefinitionNotWritable(SregError):
    """A kind or a limit that cannot be written as the definitions file: the field it is on and why."""

    def __init__(self, where: str, why: str) -> None:
        super().__init__(f"{where}: {why}")
        self.where = where


@dataclass(frozen=True, kw_only=True)
class Time:
    """A time, in microseconds since 1970, between `earliest` and `latest`. The value is an int."""

    earliest: int
    latest: int
    sensitive: bool = False


@dataclass(frozen=True, kw_only=True)
class Amount:
    """An amount in minor units (cents, paisa), between `least` and `most`. The value is an int."""

    least: int
    most: int
    sensitive: bool = False


@dataclass(frozen=True, kw_only=True)
class YesNo:
    """A yes or no: `allowed` says which a start may state. The value is a bool."""

    allowed: Literal["yes", "no", "either"] = "either"
    sensitive: bool = False


@dataclass(frozen=True, kw_only=True)
class Text:
    """A text of `shortest` to `longest` characters of the classes `format`; the values are the `Literal` the field is annotated with, any str otherwise."""

    longest: int
    shortest: int = 0
    format: Sequence[TextWord] = CLASS_ORDER
    sensitive: bool = False


@dataclass(frozen=True, kw_only=True)
class StateText:
    """A text fact that is the kind's state: its limits, the state a unit starts in and the steps (from, to) a unit may take."""

    longest: int
    first: str
    steps: Sequence[tuple[str, str]]
    shortest: int = 0
    format: Sequence[TextWord] = CLASS_ORDER
    sensitive: bool = False


@dataclass(frozen=True, kw_only=True)
class Bytes:
    """Bytes of `shortest` to `longest` bytes. The value is bytes."""

    longest: int
    shortest: int = 0
    sensitive: bool = False


@dataclass(frozen=True, kw_only=True)
class Number:
    """A whole number between `least` and `most`. The value is an int."""

    least: int
    most: int
    sensitive: bool = False


@dataclass(frozen=True, kw_only=True)
class Decimal:
    """A decimal of `scale` digits after the point, between `least` and `most` whole units at that scale. The value is its text, such as "12.50"."""

    scale: int
    least: int
    most: int
    sensitive: bool = False


Mark = Time | Amount | YesNo | Text | StateText | Bytes | Number | Decimal
"""The limits a fact carries: one case for each type of fact."""

T = TypeVar("T")


def _whole(where: str, given: int) -> str:
    if isinstance(given, bool):
        raise DefinitionNotWritable(where, "a limit is a whole number, not a bool")
    return str(given)


def _quoted(given: str) -> str:
    return json.dumps(given, ensure_ascii=False)


def _text_limits(where: str, shortest: int, longest: int, format: Sequence[TextWord], only: tuple[str, ...] | None) -> str:
    classes = [word for word in CLASS_ORDER if word in format]
    choices = '"any"' if only is None else '{"only":' + json.dumps(list(only), ensure_ascii=False, separators=(",", ":")) + "}"
    return (
        f'{{"type":"text","shortest":{_whole(where + ".shortest", shortest)},"longest":{_whole(where + ".longest", longest)},'
        f'"format":{json.dumps(classes, separators=(",", ":"))},"choices":{choices}}}'
    )


def _limits(where: str, mark: Mark, only: tuple[str, ...] | None) -> str:
    """The limits of a fact as the file writes them, each type its own case."""
    match mark:
        case Time():
            return f'{{"type":"time","earliest":{_whole(where + ".earliest", mark.earliest)},"latest":{_whole(where + ".latest", mark.latest)}}}'
        case Amount():
            return f'{{"type":"amount","least":{_whole(where + ".least", mark.least)},"most":{_whole(where + ".most", mark.most)}}}'
        case YesNo():
            low, high = {"no": (0, 0), "yes": (1, 1), "either": (0, 1)}[mark.allowed]
            return f'{{"type":"yes_no","low":{low},"high":{high}}}'
        case Text() | StateText():
            return _text_limits(where, mark.shortest, mark.longest, mark.format, only)
        case Bytes():
            return f'{{"type":"bytes","shortest":{_whole(where + ".shortest", mark.shortest)},"longest":{_whole(where + ".longest", mark.longest)}}}'
        case Number():
            return f'{{"type":"number","least":{_whole(where + ".least", mark.least)},"most":{_whole(where + ".most", mark.most)}}}'
        case Decimal():
            return (
                f'{{"type":"decimal","scale":{_whole(where + ".scale", mark.scale)},"least":{_whole(where + ".least", mark.least)},'
                f'"most":{_whole(where + ".most", mark.most)}}}'
            )
        case _:
            assert_never(mark)


@dataclass(frozen=True)
class FactMade:
    """One fact of a kind: its name, its limits, whether a start must state it, and the values a text takes."""

    name: str
    mark: Mark
    required: bool
    only: tuple[str, ...] | None

    def json(self) -> str:
        """The fact as the file writes it."""
        sensitive = "true" if self.mark.sensitive else "false"
        required = "true" if self.required else "false"
        return f'{{"name":{_quoted(self.name)},"sensitive":{sensitive},"required":{required},"limits":{_limits(self.name, self.mark, self.only)}}}'


@dataclass(frozen=True)
class KindMade:
    """A kind as the classes make it: its name, atom, access, state and facts."""

    name: str
    atom: Atom
    access: Access
    state_fact: str
    first: str
    steps: tuple[tuple[str, str], ...]
    facts: tuple[FactMade, ...]

    def json(self) -> str:
        """The kind as the file writes it, in the file's order of parts."""
        steps = ",".join(f'{{"from":{_quoted(origin)},"to":{_quoted(target)}}}' for origin, target in self.steps)
        facts = ",".join(each.json() for each in self.facts)
        return (
            f'{{"name":{_quoted(self.name)},"atom":"{self.atom}","access":"{self.access}","state":{_quoted(self.state_fact)},'
            f'"first":{_quoted(self.first)},"steps":[{steps}],"facts":[{facts}]}}'
        )


class KindNotDefined(SregError):
    """A class given as a kind was not made one by `kind`."""

    def __init__(self, name: str) -> None:
        super().__init__(f"{name} is not a kind: it is not decorated with kind(...)")


_MADE: dict[type[object], KindMade] = {}


def made(cls: type[object]) -> KindMade:
    """The kind `cls` was made into by `kind`."""
    found = _MADE.get(cls)
    if found is None:
        raise KindNotDefined(cls.__name__)
    return found


def _literal_values(given: object) -> tuple[str, ...] | None:
    """The values of a `Literal` annotation (or of its optional form), None for a plain str."""
    if get_origin(given) is Literal:
        values = get_args(given)
        if not all(isinstance(each, str) for each in values):
            raise DefinitionNotWritable("Literal", "a text fact's values are all str")
        return tuple(str(each) for each in values)
    if isinstance(given, types.UnionType):
        members = [each for each in get_args(given) if each is not type(None)]
        if len(members) == 1:
            return _literal_values(members[0])
    return None


def _read(cls: type[object], atom: Atom, access: Access) -> KindMade:
    if not is_dataclass(cls):
        raise KindNotDefined(cls.__name__)
    hints = get_type_hints(cls, include_extras=True)
    facts: list[FactMade] = []
    state: tuple[str, StateText] | None = None
    for each in fields(cls):
        hint = hints[each.name]
        if get_origin(hint) is not Annotated:
            raise DefinitionNotWritable(f"{cls.__name__}.{each.name}", "a fact's annotation is Annotated[type, limits]")
        arguments = get_args(hint)
        marks = [meta for meta in arguments[1:] if isinstance(meta, (Time, Amount, YesNo, Text, StateText, Bytes, Number, Decimal))]
        if len(marks) != 1:
            raise DefinitionNotWritable(f"{cls.__name__}.{each.name}", "a fact carries exactly one of Time, Amount, YesNo, Text, StateText, Bytes, Number or Decimal")
        mark = marks[0]
        if isinstance(mark, StateText):
            if state is not None:
                raise DefinitionNotWritable(cls.__name__, "a kind has one state: a second StateText is on " + each.name)
            state = (each.name, mark)
        only = _literal_values(arguments[0]) if isinstance(mark, (Text, StateText)) else None
        required = each.default is MISSING and each.default_factory is MISSING
        facts.append(FactMade(each.name, mark, required, only))
    if state is None:
        raise DefinitionNotWritable(cls.__name__, "a kind has a state: one fact is a StateText")
    state_fact, stated = state
    steps = tuple((origin, target) for origin, target in stated.steps)
    return KindMade(cls.__name__, atom, access, state_fact, stated.first, steps, tuple(facts))


@dataclass_transform(kw_only_default=True, frozen_default=True)
def kind(*, atom: Atom, access: Access) -> Callable[[type[T]], type[T]]:
    """Makes the class a kind named as the class is: a frozen keyword-only dataclass whose fields are its facts."""

    def decorate(cls: type[T]) -> type[T]:
        record = dataclass(frozen=True, kw_only=True)(cls)
        _MADE[record] = _read(record, atom, access)
        return record

    return decorate


def definitions(*kinds: type[object]) -> str:
    """The definitions file's text of the kinds, in the order given: the same kinds always make the same bytes."""
    return '{"kinds":[' + ",".join(made(each).json() for each in kinds) + "]}"
