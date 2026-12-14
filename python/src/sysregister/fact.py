"""A fact's value (crates/base/src/fact.rs): one typed variant of seven, numbered once.

Its bytes are a time's, an amount's or a number's 8 big-endian, a decimal's units then its scale (each 8 big-endian), a yes or no's 1,
text as UTF-8, bytes as they are. Whether a value stands in its declaration's limits is the engine's check, not the SDK's.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

from .base import SregError
from .ids import Id
from .octets import i64, read_i64


@dataclass(frozen=True)
class TimeValue:
    micros: int


@dataclass(frozen=True)
class AmountValue:
    minor: int


@dataclass(frozen=True)
class YesNoValue:
    flag: bool


@dataclass(frozen=True)
class TextValue:
    text: str


@dataclass(frozen=True)
class BytesValue:
    content: bytes


@dataclass(frozen=True)
class NumberValue:
    number: int


@dataclass(frozen=True)
class DecimalValue:
    units: int
    scale: int


FactValue = TimeValue | AmountValue | YesNoValue | TextValue | BytesValue | NumberValue | DecimalValue


def fact_type_number(of: FactValue) -> int:
    """The number a value's type has (`FactType`)."""
    match of:
        case TimeValue():
            return 1
        case AmountValue():
            return 2
        case YesNoValue():
            return 3
        case TextValue():
            return 4
        case BytesValue():
            return 5
        case NumberValue():
            return 6
        case DecimalValue():
            return 7


def encode_value(of: FactValue) -> bytes:
    """The value's bytes, as the store and the leaf take them."""
    match of:
        case TimeValue(micros):
            return i64(micros)
        case AmountValue(minor):
            return i64(minor)
        case YesNoValue(flag):
            return b"\x01" if flag else b"\x00"
        case TextValue(text):
            return text.encode("utf-8")
        case BytesValue(content):
            return content
        case NumberValue(number):
            return i64(number)
        case DecimalValue(units, scale):
            return i64(units) + i64(scale)


class ValueMalformed(SregError):
    """Stored bytes that are not a value of their type, or a type number no type has."""

    def __init__(self, type_number: int, why: str) -> None:
        super().__init__(f"a fact value of type {type_number} is malformed: {why}")
        self.type_number = type_number


def _whole(type_number: int, content: bytes) -> int:
    if len(content) != 8:
        raise ValueMalformed(type_number, f"{len(content)} bytes where 8 are held")
    return read_i64(content, 0)


def decode_value(type_number: int, content: bytes) -> FactValue:
    """A stored value: its type number and its bytes (`decode`)."""
    match type_number:
        case 1:
            return TimeValue(_whole(type_number, content))
        case 2:
            return AmountValue(_whole(type_number, content))
        case 3:
            if len(content) != 1 or content[0] > 1:
                raise ValueMalformed(type_number, "a yes or no is one byte, 0 or 1")
            return YesNoValue(content[0] == 1)
        case 4:
            try:
                return TextValue(content.decode("utf-8"))
            except UnicodeDecodeError as failure:
                raise ValueMalformed(type_number, "the text is not UTF-8") from failure
        case 5:
            return BytesValue(content)
        case 6:
            return NumberValue(_whole(type_number, content))
        case 7:
            if len(content) != 16:
                raise ValueMalformed(type_number, f"{len(content)} bytes where 16 are held")
            return DecimalValue(read_i64(content, 0), read_i64(content, 8))
    raise ValueMalformed(type_number, "no fact type has this number")


Stance = Literal["assert", "retract"]


def stance_number(of: Stance) -> int:
    return 1 if of == "assert" else 2


def stance_of(number: int) -> Stance:
    if number == 1:
        return "assert"
    if number == 2:
        return "retract"
    raise ValueMalformed(number, "no stance has this number")


@dataclass(frozen=True)
class ActFactAsk:
    """What a fact states about an action: an attribute and its value, with no stance."""

    attribute: Id
    value: FactValue


@dataclass(frozen=True)
class FactAsk:
    """What a fact states about a unit: an attribute, its value and whether it is asserted or taken back."""

    attribute: Id
    value: FactValue
    stance: Stance
