"""Moves of value by currency name, as the content of one act (design.md section 5; crates/front/src/byname.rs, transaction_def.rs).

A move lowers one account and raises another by one amount in one currency; several moves are one act, applied whole or refused whole. Each
currency is turned to the measure the project's naming gives it, so the act is a signed command: an ask that moves value carries a custom key
(the claim's id), which the body form of an act cannot carry (the engine refuses a body that moves value, JG414).
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass

from .base import SregError
from .command import Content, Transfer
from .ids import Id, issue_id
from .measures import measure_of
from .octets import I64_LEAST, I64_MOST


@dataclass(frozen=True)
class Move:
    """One move of value: an amount in a currency from one account to another, in whole minor units (won, cents)."""

    currency: str
    amount: int
    from_unit: Id
    to_unit: Id


class EntryEmpty(SregError):
    """An entry with no move: an act that moves nothing is no entry."""

    def __init__(self) -> None:
        super().__init__("an entry names no move: give at least one")


class MoveAmountUnwritable(SregError):
    """An amount the body cannot hold: not a whole number within 64 bits."""

    def __init__(self, currency: str, why: str) -> None:
        super().__init__(f"the amount of the move in {currency} cannot be written: {why}")
        self.currency = currency


def _whole_of(currency: str, given: int) -> int:
    if isinstance(given, bool) or not isinstance(given, int):
        raise MoveAmountUnwritable(currency, "it is not a whole number")
    if given < I64_LEAST or given > I64_MOST:
        raise MoveAmountUnwritable(currency, "it is beyond a 64-bit whole number")
    return given


def entry_content(reason: str, project: Id, moves: Sequence[Move]) -> Content:
    """The content of an act that moves `moves`: every move applied, or none; its operation is Transfer."""
    if not moves:
        raise EntryEmpty()
    transfers = tuple(Transfer(measure_of(project, move.currency), _whole_of(move.currency, move.amount), move.from_unit, move.to_unit) for move in moves)
    return Content(issue_id(), reason, transfers=transfers)
