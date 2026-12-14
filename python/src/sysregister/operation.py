"""A call of an operation kind by its name (design.md 4.1; founder, 2026-12-01: "yes. transfer is an act, no?").

A developer writes::

    db.call("PaySale", {"payer": buyer_account, "till": shop_account, "price": Amount(25000), "label": "sale 1"})

and everything the operation kind's steps do (the sale started, the payment transferred) is one act. The call is typed by the definitions
the client holds (each parameter's type and the operation's grant word); the version is the one the wall holds in force. An operation whose
steps include a transfer moves value, and a body of an act cannot carry the request key a value ask needs (JG414), so the call is always
sent as a signed command (`sign_command`), its call part written as the engine writes it.
"""

from __future__ import annotations

from collections.abc import Mapping

from .base import SregError
from .command import Argument, Call, Content, Operation, UnitHanded, empty_content
from .definitions import DefinedOperation, DefinedParameter
from .fact import AmountValue, BytesValue, DecimalValue, FactValue, NumberValue, TextValue, TimeValue, YesNoValue
from .ids import Id, parse_id
from .named import Amount, Decimal, FactInput, FactValueMismatch, FactValueUnwritable, Time
from .octets import I64_LEAST, I64_MOST

OperationArguments = Mapping[str, FactInput | Id]
"""What a developer gives for each parameter of an operation kind: a fact's value for a fact parameter, an existing unit's id for a unit parameter."""


class OperationNotDefined(SregError):
    """The definitions the client holds name no operation kind of this name."""

    def __init__(self, name: str) -> None:
        super().__init__(f"the definitions the client holds name no operation kind {name}: give the definitions to the client, and deploy them")
        self.name = name


class OperationArgumentMissing(SregError):
    """The call gives no value for a parameter of the operation kind."""

    def __init__(self, operation: str, parameter: str) -> None:
        super().__init__(f"the call of {operation} gives no value for its parameter {parameter}")
        self.operation = operation
        self.parameter = parameter


class OperationArgumentUnknown(SregError):
    """The call gives a value for a name the operation kind has no parameter of."""

    def __init__(self, operation: str, parameter: str) -> None:
        super().__init__(f"{operation} has no parameter {parameter}")
        self.operation = operation
        self.parameter = parameter


class OperationNotHeld(SregError):
    """The wall holds no operation kind of this name in force: the definitions are not deployed to it yet."""

    def __init__(self, name: str) -> None:
        super().__init__(f"the wall holds no operation kind {name} in force: deploy the definitions first")
        self.name = name


_GRANTED: dict[str, Operation] = {
    "start": Operation.START,
    "state": Operation.STATE,
    "retract": Operation.RETRACT,
    "join": Operation.JOIN,
    "leave": Operation.LEAVE,
}


def _whole_of(parameter: str, given: int) -> int:
    if isinstance(given, bool) or not isinstance(given, int):
        raise FactValueUnwritable(parameter, "it is not a whole number")
    if given < I64_LEAST or given > I64_MOST:
        raise FactValueUnwritable(parameter, "it is beyond a 64-bit whole number")
    return given


def _decimal_of(parameter: str, text: str) -> FactValue:
    """A decimal's text as its units and its scale: the digits with no point, and the digits after the point."""
    whole, point, fraction = text.partition(".")
    digits = f"{whole}{fraction}"
    unsigned = digits[1:] if digits.startswith("-") else digits
    if not unsigned or not unsigned.isascii() or not unsigned.isdigit() or (point == "." and not fraction):
        raise FactValueUnwritable(parameter, f"{text!r} is not a decimal")
    return DecimalValue(_whole_of(parameter, int(digits)), len(fraction))


def _value_of(parameter: str, type_word: str, given: FactInput | Id) -> FactValue:
    """The value of a fact parameter of the type the file declares it, from what the developer gave."""
    match given:
        case Amount(minor):
            if type_word != "amount":
                raise FactValueMismatch(parameter, type_word, "amount")
            return AmountValue(_whole_of(parameter, minor))
        case Time(micros):
            if type_word != "time":
                raise FactValueMismatch(parameter, type_word, "time")
            return TimeValue(_whole_of(parameter, micros))
        case Decimal(text):
            if type_word != "decimal":
                raise FactValueMismatch(parameter, type_word, "decimal")
            return _decimal_of(parameter, text)
        case bool():
            if type_word == "yes_no":
                return YesNoValue(given)
        case int():
            match type_word:
                case "amount":
                    return AmountValue(_whole_of(parameter, given))
                case "time":
                    return TimeValue(_whole_of(parameter, given))
                case "number":
                    return NumberValue(_whole_of(parameter, given))
        case str():
            match type_word:
                case "text":
                    return TextValue(given)
                case "decimal":
                    return _decimal_of(parameter, given)
        case bytes():
            if type_word == "bytes":
                return BytesValue(given)
    raise FactValueMismatch(parameter, type_word, type(given).__name__)


def _placed(parameter: DefinedParameter, asked: FactInput | Id, arguments: list[Argument], units: list[UnitHanded]) -> None:
    """Puts what was given for `parameter` among the call's units when the parameter is a unit's, among its arguments when it is a fact's."""
    if parameter.unit is not None:
        if not isinstance(asked, str):
            raise FactValueMismatch(parameter.name, f"a unit of {parameter.unit}", "a value that is no unit id")
        units.append(UnitHanded(parameter.name, parse_id(asked)))
    elif parameter.type is not None:
        arguments.append(Argument(parameter.name, _value_of(parameter.name, parameter.type, asked)))


def call_of(operation: DefinedOperation, version: int, given: OperationArguments) -> Call:
    """The call `given` makes of the operation kind `operation`, at the version `version` the wall holds in force, typed by the file's parameters."""
    names = {each.name for each in operation.parameters}
    for name in given:
        if name not in names:
            raise OperationArgumentUnknown(operation.name, name)
    arguments: list[Argument] = []
    units: list[UnitHanded] = []
    for parameter in operation.parameters:
        if parameter.name not in given:
            raise OperationArgumentMissing(operation.name, parameter.name)
        _placed(parameter, given[parameter.name], arguments, units)
    return Call(operation.name, version, _GRANTED[operation.grant], tuple(arguments), tuple(units))


def call_content(reason: str, call: Call) -> Content:
    """The content of an act that calls `call`: every step of the operation kind is applied by the writer in this one act, or none."""
    return Content(empty_content(reason).transaction, reason, call=call)


__all__ = [
    "OperationArgumentMissing",
    "OperationArgumentUnknown",
    "OperationArguments",
    "OperationNotDefined",
    "OperationNotHeld",
    "call_content",
    "call_of",
]
