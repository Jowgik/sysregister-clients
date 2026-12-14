"""A fact declaration (crates/engine/src/declaration/fact.rs): an attribute with its fact type and its limits.

Each type holds exactly the parts it takes: a text a format, a length and, when stated, the only values it allows; a decimal a scale;
every type a low and a high limit. Whether the limits are the limits of the type is the engine's check.
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import IntEnum
from typing import Literal

from .fact import (
    AmountValue,
    BytesValue,
    DecimalValue,
    NumberValue,
    TextValue,
    TimeValue,
    YesNoValue,
    fact_type_number,
)
from .ids import Id
from .leaf import Field, f_absent, f_bytes, f_id, f_int
from .put import Put


class TextClass(IntEnum):
    """A class of characters a text format admits, each by its bit."""

    DIGIT = 1
    LETTER = 2
    SPACE = 4
    PUNCTUATION = 8


Allowed = Literal["no", "yes", "either"]
Need = Literal["optional", "required"]


@dataclass(frozen=True)
class TimeLimits:
    earliest: int
    latest: int


@dataclass(frozen=True)
class AmountLimits:
    least: int
    most: int


@dataclass(frozen=True)
class YesNoLimits:
    allowed: Allowed


@dataclass(frozen=True)
class TextLimits:
    shortest: int
    longest: int
    format: tuple[TextClass, ...]
    allowed: tuple[str, ...] | None = None
    """The only values the text allows; None admits every value its format and length admit."""


@dataclass(frozen=True)
class BytesLimits:
    shortest: int
    longest: int


@dataclass(frozen=True)
class NumberLimits:
    least: int
    most: int


@dataclass(frozen=True)
class DecimalLimits:
    scale: int
    least: int
    most: int


Limits = TimeLimits | AmountLimits | YesNoLimits | TextLimits | BytesLimits | NumberLimits | DecimalLimits


@dataclass(frozen=True)
class FactDeclaration:
    attribute: Id
    limits: Limits
    need: Need


def limits_name(limits: Limits) -> str:
    """The name of the type the limits are of, as the definitions file writes it."""
    match limits:
        case TimeLimits():
            return "time"
        case AmountLimits():
            return "amount"
        case YesNoLimits():
            return "yes_no"
        case TextLimits():
            return "text"
        case BytesLimits():
            return "bytes"
        case NumberLimits():
            return "number"
        case DecimalLimits():
            return "decimal"


def _type_number(limits: Limits) -> int:
    match limits:
        case TimeLimits():
            return fact_type_number(TimeValue(0))
        case AmountLimits():
            return fact_type_number(AmountValue(0))
        case YesNoLimits():
            return fact_type_number(YesNoValue(False))
        case TextLimits():
            return fact_type_number(TextValue(""))
        case BytesLimits():
            return fact_type_number(BytesValue(b""))
        case NumberLimits():
            return fact_type_number(NumberValue(0))
        case DecimalLimits():
            return fact_type_number(DecimalValue(0, 0))


def _span(limits: Limits) -> tuple[int, int]:
    """The low and the high limit, as the store takes them (`Limits::span`)."""
    match limits:
        case TimeLimits(earliest, latest):
            return (earliest, latest)
        case AmountLimits(least, most) | NumberLimits(least, most):
            return (least, most)
        case DecimalLimits(_, least, most):
            return (least, most)
        case YesNoLimits(allowed):
            if allowed == "no":
                return (0, 0)
            return (1, 1) if allowed == "yes" else (0, 1)
        case TextLimits(shortest, longest, _, _) | BytesLimits(shortest, longest):
            return (shortest, longest)


def _format_bits(format_: tuple[TextClass, ...]) -> int:
    bits = 0
    for each in format_:
        bits |= int(each)
    return bits


def _allowed_ordered(allowed: tuple[str, ...]) -> list[str]:
    """A text's allowed values in the order the engine keeps them: ordered by their UTF-8 bytes, each once."""
    return sorted(set(allowed), key=lambda each: each.encode("utf-8"))


def _allowed_bytes(allowed: list[str]) -> bytes:
    put = Put().count(len(allowed))
    for each in allowed:
        put.text(each)
    return put.done()


def _need_number(need: Need) -> int:
    return 1 if need == "optional" else 2


def declaration_fields(declaration: FactDeclaration) -> list[Field]:
    """The declaration as fields of its command's hash (`FactDeclaration::fields`)."""
    limits = declaration.limits
    low, high = _span(limits)
    fields: list[Field] = [f_id(declaration.attribute), f_int(_type_number(limits)), f_int(low), f_int(high)]
    match limits:
        case TextLimits(_, _, format_, allowed):
            fields.append(f_int(_format_bits(format_)))
            fields.append(f_absent() if allowed is None else f_bytes(_allowed_bytes(_allowed_ordered(allowed))))
        case DecimalLimits(scale, _, _):
            fields.append(f_int(scale))
            fields.append(f_absent())
        case TimeLimits() | AmountLimits() | YesNoLimits() | BytesLimits() | NumberLimits():
            fields.append(f_absent())
            fields.append(f_absent())
    fields.append(f_int(_need_number(declaration.need)))
    return fields


def put_declaration(put: Put, declaration: FactDeclaration) -> None:
    """The declaration as a stored command holds it, after its case number: the attribute, the need, then the limits."""
    limits = declaration.limits
    low, high = _span(limits)
    put.id(declaration.attribute).number(_need_number(declaration.need))
    put.number(_type_number(limits)).number(low).number(high)
    match limits:
        case TextLimits(_, _, format_, allowed):
            put.number(_format_bits(format_))
            if allowed is None:
                put.number(1)
            else:
                ordered = _allowed_ordered(allowed)
                put.number(2).count(len(ordered))
                for each in ordered:
                    put.text(each)
        case DecimalLimits(scale, _, _):
            put.number(scale)
        case TimeLimits() | AmountLimits() | YesNoLimits() | BytesLimits() | NumberLimits():
            pass
