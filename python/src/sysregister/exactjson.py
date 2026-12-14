"""A JSON reader that keeps every whole number exact.

A definitions file writes limits as 64-bit whole numbers; every number here is read as a Python `int`, and a number with a fraction or
an exponent is no number the file takes and is refused. A name written twice in one object is refused. The front is the judge of the
file's shape and limits; this reader only turns the text into values the SDK can read exactly.
"""

from __future__ import annotations

import json
from typing import TypeAlias

from .base import SregError

Exact: TypeAlias = "None | bool | int | str | list[Exact] | dict[str, Exact]"


class ExactJsonUnreadable(SregError):
    """The text is not JSON the definitions file is written in."""

    def __init__(self, why: str) -> None:
        super().__init__(f"the text is not readable as the definitions file's JSON: {why}")
        self.why = why


def _no_fraction(text: str) -> object:
    raise ExactJsonUnreadable(f"{text} is not a whole number: no fraction and no exponent")


def _no_constant(text: str) -> object:
    raise ExactJsonUnreadable(f"{text} is no JSON value")


def _members(pairs: list[tuple[str, object]]) -> dict[str, object]:
    held: dict[str, object] = {}
    for name, member in pairs:
        if name in held:
            raise ExactJsonUnreadable(f"the name {name!r} is written twice")
        held[name] = member
    return held


def parse_exact(text: str) -> Exact:
    """The value `text` holds, every whole number an `int`."""
    try:
        parsed: Exact = json.loads(text, parse_float=_no_fraction, parse_constant=_no_constant, object_pairs_hook=_members)
    except json.JSONDecodeError as failure:
        raise ExactJsonUnreadable(f"{failure.msg} at character {failure.pos}") from failure
    except ValueError as failure:
        raise ExactJsonUnreadable(str(failure)) from failure
    return parsed
