"""The answer of the signed read `POST /v1/walls/{wall}/reads` (crates/serve/src/lib.rs `facts`; its body is the contract's `ReadBody`).

The facts a unit holds now, each with its stance and the transaction that stated it; a retraction is a line of its own. The answer is
read by its fields; a field the answer lacks or types otherwise is a `WireError`.
"""

from __future__ import annotations

from dataclasses import dataclass

from .fact import FactValue, Stance, decode_value, stance_of
from .fields import Fields
from .ids import Id, parse_id
from .octets import from_base64


@dataclass(frozen=True)
class HeldFact:
    """A fact a unit holds, as a read shows it: its stance and the transaction that stated it."""

    attribute: Id
    value: FactValue
    stance: Stance
    transaction: Id


@dataclass(frozen=True)
class UnitFacts:
    """`POST /v1/walls/{wall}/reads`: the unit and the facts it holds now."""

    unit: Id
    facts: tuple[HeldFact, ...]


def unit_facts_of(fields: Fields) -> UnitFacts:
    """The signed read's answer, each fact's value decoded by its `type`."""
    return UnitFacts(
        unit=parse_id(fields.text("unit")),
        facts=tuple(
            HeldFact(
                attribute=parse_id(each.text("attribute")),
                value=decode_value(each.number("type"), from_base64(each.text("value"))),
                stance=stance_of(each.number("stance")),
                transaction=parse_id(each.text("transaction")),
            )
            for each in fields.entries("facts")
        ),
    )
