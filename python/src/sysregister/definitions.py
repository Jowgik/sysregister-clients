"""The definitions file (crates/front/src/definitions.rs; ADR 0005 section 5).

One JSON text per project that holds its kinds by name, each with its facts by name, their type, limits, whether a start must state
them and whether they are personal data. The front reads the file whole and judges it. The SDK reads from it only what it needs to sign
a deploy step and to type a developer's values: each fact's declaration, made as the front's compile makes it, and each kind's fact
names. A file the SDK cannot read in that way is refused here, naming the field; a file it reads and the front refuses is the front's
refusal, with the front's line and field.
"""

from __future__ import annotations

from dataclasses import dataclass

from .declaration import (
    Allowed,
    AmountLimits,
    BytesLimits,
    DecimalLimits,
    FactDeclaration,
    Limits,
    Need,
    NumberLimits,
    TextClass,
    TextLimits,
    TimeLimits,
    YesNoLimits,
)
from .base import SregError
from .exactjson import Exact, parse_exact
from .ids import Id
from .measures import is_measure_name, measure_of
from .names import attribute_of


class DefinitionsUnreadable(SregError):
    """The file is not the shape the SDK reads: the field named is absent, of another type or a word the field does not take."""

    def __init__(self, field_name: str, why: str) -> None:
        super().__init__(f"the definitions file's {field_name}: {why}")
        self.field = field_name
        self.why = why


@dataclass(frozen=True)
class DefinedFact:
    """One fact of a kind, as the file writes it and as its declaration reads."""

    name: str
    attribute: Id
    sensitive: bool
    declaration: FactDeclaration
    unique: str | None = None
    """How the fact is held unique among its kind's units (`"unique": "exact"` or `"ignoring_case"` on the fact), or None when it is not."""


@dataclass(frozen=True)
class DefinedMeasure:
    """A currency of the file: the name a developer writes and the measure id the project's naming gives it."""

    name: str
    measure: Id


@dataclass(frozen=True)
class DefinedParameter:
    """A parameter of an operation kind as the file writes it: a fact's type by its word, or an existing unit of a kind."""

    name: str
    type: str | None
    unit: str | None


@dataclass(frozen=True)
class DefinedOperation:
    """An operation kind of the file: its name, the one operation it is called under (its grant word) and its parameters."""

    name: str
    grant: str
    parameters: tuple[DefinedParameter, ...]


_TYPE_WORDS = ("time", "amount", "yes_no", "text", "bytes", "number", "decimal")
_GRANT_WORDS = ("start", "state", "retract", "join", "leave")


def _operation_of(kind: _Shape) -> DefinedOperation:
    """The operation kind a kind of the file writes in its `operation`, read as far as a call needs: its name, grant and parameters."""
    body = kind.shape("operation")
    grant = body.text("grant")
    if grant not in _GRANT_WORDS:
        raise DefinitionsUnreadable(f"{body.where}.grant", "is not start, state, retract, join or leave")
    parameters: list[DefinedParameter] = []
    for at, written in enumerate(body.entries("parameters")):
        parameter = _Shape.of(f"{body.where}.parameters[{at}]", written)
        name = parameter.text("name")
        typed = parameter.member("type")
        if isinstance(typed, dict):
            parameters.append(DefinedParameter(name, None, _Shape.of(f"{parameter.where}.type", typed).text("unit")))
        elif isinstance(typed, str) and typed in _TYPE_WORDS:
            parameters.append(DefinedParameter(name, typed, None))
        else:
            raise DefinitionsUnreadable(f"{parameter.where}.type", "is not a fact type")
    return DefinedOperation(body.text("name"), grant, tuple(parameters))


@dataclass(frozen=True)
class DefinedKind:
    """One kind of the file: its name, its facts, the names of the facts it marks unique, each unique on its own (unique.py), and the
    currencies its units hold value in (none when the kind writes no value). A membership kind also holds the kinds its members may be, in
    the file's order, and the state fact its nodes state with the first state a node begins in."""

    name: str
    facts: tuple[DefinedFact, ...]
    unique: tuple[str, ...] = ()
    measures: tuple[DefinedMeasure, ...] = ()
    atom: str | None = None
    member_kinds: tuple[str, ...] = ()
    state: str | None = None
    first: str | None = None


@dataclass(frozen=True)
class Defined:
    """What a definitions file makes for a project: every kind, every fact declaration once, in the order the file first names them, and every currency once."""

    project: Id
    kinds: tuple[DefinedKind, ...]
    declarations: tuple[FactDeclaration, ...]
    measures: tuple[DefinedMeasure, ...] = ()
    operations: tuple[DefinedOperation, ...] = ()
    """The operation kinds the file holds, each by its name, grant and parameters."""


class _Shape:
    """An object of the file, its fields read by name, each of a type."""

    def __init__(self, where: str, members: dict[str, Exact]) -> None:
        self.where = where
        self.members = members

    @staticmethod
    def of(where: str, value: Exact) -> _Shape:
        if not isinstance(value, dict):
            raise DefinitionsUnreadable(where, "is not an object")
        return _Shape(where, value)

    def member(self, name: str) -> Exact:
        if name not in self.members:
            raise DefinitionsUnreadable(f"{self.where}.{name}", "is missing")
        return self.members[name]

    def text(self, name: str) -> str:
        found = self.member(name)
        if not isinstance(found, str):
            raise DefinitionsUnreadable(f"{self.where}.{name}", "is not text")
        return found

    def whole(self, name: str) -> int:
        found = self.member(name)
        if isinstance(found, bool) or not isinstance(found, int):
            raise DefinitionsUnreadable(f"{self.where}.{name}", "is not a whole number")
        return found

    def flag(self, name: str) -> bool:
        found = self.member(name)
        if not isinstance(found, bool):
            raise DefinitionsUnreadable(f"{self.where}.{name}", "is not true or false")
        return found

    def entries(self, name: str) -> list[Exact]:
        found = self.member(name)
        if not isinstance(found, list):
            raise DefinitionsUnreadable(f"{self.where}.{name}", "is not a list")
        return found

    def has(self, name: str) -> bool:
        """Whether the object writes a member of this name: an optional member of the file is read only when it is written."""
        return name in self.members

    def shape(self, name: str) -> _Shape:
        return _Shape.of(f"{self.where}.{name}", self.member(name))


_CLASSES: dict[str, TextClass] = {"digit": TextClass.DIGIT, "letter": TextClass.LETTER, "space": TextClass.SPACE, "punctuation": TextClass.PUNCTUATION}


def _class_of(where: str, word: Exact) -> TextClass:
    if not isinstance(word, str) or word not in _CLASSES:
        raise DefinitionsUnreadable(where, "is not digit, letter, space or punctuation")
    return _CLASSES[word]


def _allowed_of(where: str, low: int, high: int) -> Allowed:
    """The values a yes or no allows, from its span over no (0) and yes (1)."""
    if low == 0 and high == 0:
        return "no"
    if low == 1 and high == 1:
        return "yes"
    if low == 0 and high == 1:
        return "either"
    raise DefinitionsUnreadable(where, "is not a span over no (0) and yes (1): 0 and 0, 1 and 1, or 0 and 1")


def _limits_of(shape: _Shape) -> Limits:
    """The limits a fact's `limits` object writes, as the declaration takes them."""
    type_word = shape.text("type")
    match type_word:
        case "time":
            return TimeLimits(shape.whole("earliest"), shape.whole("latest"))
        case "amount":
            return AmountLimits(shape.whole("least"), shape.whole("most"))
        case "yes_no":
            return YesNoLimits(_allowed_of(shape.where, shape.whole("low"), shape.whole("high")))
        case "text":
            classes = [_class_of(f"{shape.where}.format[{at}]", word) for at, word in enumerate(shape.entries("format"))]
            format_ = tuple(dict.fromkeys(classes))
            choices = shape.member("choices")
            if choices == "any":
                return TextLimits(shape.whole("shortest"), shape.whole("longest"), format_)
            only = _Shape.of(f"{shape.where}.choices", choices).entries("only")
            allowed: list[str] = []
            for at, each in enumerate(only):
                if not isinstance(each, str):
                    raise DefinitionsUnreadable(f"{shape.where}.choices.only[{at}]", "is not text")
                allowed.append(each)
            return TextLimits(shape.whole("shortest"), shape.whole("longest"), format_, tuple(allowed))
        case "bytes":
            return BytesLimits(shape.whole("shortest"), shape.whole("longest"))
        case "number":
            return NumberLimits(shape.whole("least"), shape.whole("most"))
        case "decimal":
            return DecimalLimits(shape.whole("scale"), shape.whole("least"), shape.whole("most"))
    raise DefinitionsUnreadable(f"{shape.where}.type", f"{type_word!r} is not time, amount, yes_no, text, bytes, number or decimal")


def _unique_of(fact: _Shape) -> str | None:
    """The comparison a fact's optional `unique` writes (crates/front/src/definitions.rs: `exact` or `ignoring_case`); None when the fact writes none."""
    if not fact.has("unique"):
        return None
    word = fact.text("unique")
    if word not in ("exact", "ignoring_case"):
        raise DefinitionsUnreadable(f"{fact.where}.unique", "is not exact or ignoring_case")
    return word


def compile_definitions(project: Id, text: str) -> Defined:
    """The definitions `text` holds for the project whose wall is `project`: each fact's attribute by its name and its declaration by its limits and need.

    A name two kinds write with the same limits is one declaration; with other limits it is the front's `FactConflict`, refused here too,
    since one attribute holds one declaration.
    """
    file = _Shape.of("file", parse_exact(text))
    kinds: list[DefinedKind] = []
    declarations: list[FactDeclaration] = []
    measures: list[DefinedMeasure] = []
    operations: list[DefinedOperation] = []
    held: dict[Id, FactDeclaration] = {}
    for at, each in enumerate(file.entries("kinds")):
        kind = _Shape.of(f"kinds[{at}]", each)
        if kind.has("operation"):
            operations.append(_operation_of(kind))
        facts: list[DefinedFact] = []
        for place, fact in enumerate(kind.entries("facts")):
            written = _Shape.of(f"{kind.where}.facts[{place}]", fact)
            name = written.text("name")
            attribute = attribute_of(project, name)
            need: Need = "required" if written.flag("required") else "optional"
            declaration = FactDeclaration(attribute, _limits_of(written.shape("limits")), need)
            earlier = held.get(attribute)
            if earlier is None:
                held[attribute] = declaration
                declarations.append(declaration)
            elif earlier != declaration:
                raise DefinitionsUnreadable(written.where, f"names the fact {name} with other limits or another need than a kind before it")
            facts.append(DefinedFact(name, attribute, written.flag("sensitive"), declaration, _unique_of(written)))
        own = _measures_of(project, kind)
        for each_measure in own:
            if all(earlier.measure != each_measure.measure for earlier in measures):
                measures.append(each_measure)
        kinds.append(
            DefinedKind(
                kind.text("name"),
                tuple(facts),
                tuple(each.name for each in facts if each.unique is not None),
                own,
                kind.text("atom") if kind.has("atom") else None,
                _member_kinds_of(kind),
                kind.text("state") if kind.has("state") else None,
                kind.text("first") if kind.has("first") else None,
            )
        )
    return Defined(project, tuple(kinds), tuple(declarations), tuple(measures), tuple(operations))


def _member_kinds_of(kind: _Shape) -> tuple[str, ...]:
    """The member kinds a kind of the file names in its `membership` part (crates/front/src/membership_def.rs), in the file's order; a kind
    with no membership part names none."""
    if not kind.has("membership"):
        return ()
    part = kind.shape("membership")
    names: list[str] = []
    for at, each in enumerate(part.entries("member_kinds")):
        if not isinstance(each, str):
            raise DefinitionsUnreadable(f"{part.where}.member_kinds[{at}]", "names a kind that is not text")
        names.append(each)
    return tuple(names)


def _measures_of(project: Id, kind: _Shape) -> tuple[DefinedMeasure, ...]:
    """The currencies a kind writes in its `value`, each by its name and the project's id of it; none when the kind writes no value."""
    if "value" not in kind.members:
        return ()
    value = kind.shape("value")
    value.flag("owe")
    value.flag("hold")
    own: list[DefinedMeasure] = []
    for at, written in enumerate(value.entries("measures")):
        if not isinstance(written, str):
            raise DefinitionsUnreadable(f"{value.where}.measures[{at}]", "is not text")
        if not is_measure_name(written):
            raise DefinitionsUnreadable(f"{value.where}.measures[{at}]", f"{written!r} is not a currency name: capital letters, digits and underscores, the first a letter")
        own.append(DefinedMeasure(written, measure_of(project, written)))
    return tuple(own)


def measure_in(defined: Defined, currency: str) -> Id | None:
    """The measure id of `currency` among the definitions, or None when the file declares none of that name."""
    for each in defined.measures:
        if each.name == currency:
            return each.measure
    return None


def declaration_of(defined: Defined, attribute: Id) -> FactDeclaration | None:
    """The declaration of `attribute` among the definitions, or None when the file declares none."""
    for each in defined.declarations:
        if each.attribute == attribute:
            return each
    return None


def kind_of(defined: Defined, name: str) -> DefinedKind | None:
    """The kind named `name` among the definitions, or None when the file holds none."""
    for each in defined.kinds:
        if each.name == name:
            return each
    return None
