"""The typed client over a developer's kinds (define.py; ADR 0005 section 5; founder, 2026-11-25: "typed app clients generated from each developer's
kinds"). It is the by-name client (`db.kind(name)`, developer.py) with a start typed by the kind's class: `Note(status="draft", price=500)` is checked
by mypy, a start takes that value, and the typed client turns it to the by-name facts. It calls the by-name client and nothing else.

    app = typed(db)
    note = app.kind(Note).start(Note(status="draft", price=500))
    app.kind(Note).change(note.unit, Note(status="published"), only=["status"])
    notes = app.kind(Note).list(["status", "price"])

A change states the facts of a record named by `only`: mypy holds the values and not the names of `only`, which are checked when the call is made.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Generic, Protocol, TypeVar, assert_never

from . import define
from .base import SregError
from .client import Applied
from .define import FactMade, KindMade, Mark, made
from .developer import ListedUnit, StartedUnit
from .ids import Id
from .named import Amount as AmountValue
from .named import Decimal as DecimalValue
from .named import FactInput, NamedUnit
from .named import Time as TimeValue

T = TypeVar("T")


class FactNotOfKind(SregError):
    """A fact named in a call is not one of the kind's."""

    def __init__(self, kind: str, fact: str) -> None:
        super().__init__(f"{fact} is not a fact of the kind {kind}")
        self.kind = kind
        self.fact = fact


class FactValueNotOfType(SregError):
    """A value is not of the fact's type: a record that did not go through the checker."""

    def __init__(self, fact: str, declared: str) -> None:
        super().__init__(f"the value of the fact {fact} is not of its type {declared}")
        self.fact = fact
        self.declared = declared


class ByNameKind(Protocol):
    """The calls of the by-name client of one kind (`KindClient`, developer.py), which the typed client is made over."""

    def start(self, facts: Mapping[str, FactInput], reason: str | None = None) -> StartedUnit: ...

    def change(self, unit: Id, facts: Mapping[str, FactInput], reason: str | None = None) -> Applied: ...

    def list(self, facts: Sequence[str] | None = None) -> tuple[ListedUnit, ...]: ...

    def get(self, unit: Id, names: Sequence[str] | None = None) -> NamedUnit: ...


class ByName(Protocol):
    """The by-name client (`SysRegister`, developer.py): the kind named `name`."""

    def kind(self, name: str) -> ByNameKind: ...


def _whole(fact: str, value: object) -> int:
    if not isinstance(value, int) or isinstance(value, bool):
        raise FactValueNotOfType(fact, "int")
    return value


def _input(fact: str, mark: Mark, value: object) -> FactInput:
    """The value as the by-name client takes it: an amount, a time and a decimal are named by the kind's type, the rest are plain."""
    match mark:
        case define.Amount():
            return AmountValue(_whole(fact, value))
        case define.Time():
            return TimeValue(_whole(fact, value))
        case define.Number():
            return _whole(fact, value)
        case define.Decimal():
            if not isinstance(value, str):
                raise FactValueNotOfType(fact, "str")
            return DecimalValue(value)
        case define.YesNo():
            if not isinstance(value, bool):
                raise FactValueNotOfType(fact, "bool")
            return value
        case define.Text() | define.StateText():
            if not isinstance(value, str):
                raise FactValueNotOfType(fact, "str")
            return value
        case define.Bytes():
            if not isinstance(value, bytes):
                raise FactValueNotOfType(fact, "bytes")
            return value
        case _:
            assert_never(mark)


class TypedKind(Generic[T]):
    """One kind's units, a start typed by the kind's class."""

    def __init__(self, db: ByName, of: type[T]) -> None:
        self._made: KindMade = made(of)
        self._client = db.kind(self._made.name)

    def _named(self, record: T, facts: Sequence[FactMade]) -> dict[str, FactInput]:
        named: dict[str, FactInput] = {}
        for each in facts:
            value = getattr(record, each.name)
            if value is not None:
                named[each.name] = _input(each.name, each.mark, value)
        return named

    def start(self, record: T, reason: str | None = None) -> StartedUnit:
        """Starts a unit of the kind stating the facts `record` holds."""
        return self._client.start(self._named(record, self._made.facts), reason)

    def change(self, unit: Id, record: T, only: Sequence[str], reason: str | None = None) -> Applied:
        """States the facts of `record` named by `only` of the unit."""
        return self._client.change(unit, self._named(record, self._chosen(only)), reason)

    def list(self, facts: Sequence[str] | None = None) -> tuple[ListedUnit, ...]:
        """The kind's units, each with the facts of `facts` asked of it."""
        return self._client.list(None if facts is None else [each.name for each in self._chosen(facts)])

    def get(self, unit: Id, names: Sequence[str] | None = None) -> NamedUnit:
        """One unit with the facts of `names` and every version; with no names, the facts the client's definitions list for the kind."""
        return self._client.get(unit, None if names is None else [each.name for each in self._chosen(names)])

    def _chosen(self, names: Sequence[str]) -> tuple[FactMade, ...]:
        held = {each.name: each for each in self._made.facts}
        chosen: tuple[FactMade, ...] = ()
        for name in names:
            fact = held.get(name)
            if fact is None:
                raise FactNotOfKind(self._made.name, name)
            chosen = (*chosen, fact)
        return chosen


class Typed:
    """The client of a developer's environment, typed by kinds."""

    def __init__(self, db: ByName) -> None:
        self._db = db

    def kind(self, of: type[T]) -> TypedKind[T]:
        """The kind `of`, a start typed by its class."""
        return TypedKind(self._db, of)


def typed(db: ByName) -> Typed:
    """The typed client over `db`."""
    return Typed(db)
